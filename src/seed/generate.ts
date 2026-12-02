// Pure, deterministic generator of the synthetic dataset.
// generateDataset(seed) returns plain rows; scripts/seed.ts loads them.
//
// Amounts are handled in integer cents to avoid float drift.
// Ground truth: for each eval bank line,
//   montant_ecart = | sum(remaining due of the matched invoices) - amount received |
// so "avoir" => credit note amount, "escompte" => discount, "double_paiement" => amount, etc.

import { Rng } from "./rng.js";
import { ACTIVITES, FORMES, MOTIFS_AVOIR, NOMS, OBJETS, VILLES } from "./names.js";

export const DEFAULT_SEED = 20261130;
export const DATE_REFERENCE = "2026-11-30";

export type TypeEcart =
  | "aucun" | "paiement_partiel" | "double_paiement" | "escompte" | "avoir" | "trop_percu" | "inconnu";
export type Niveau = "facile" | "moyen" | "piege";

export interface Dataset {
  clients: { id: number; code: string; raison_sociale: string; siren: string; ville: string; alias: string[] }[];
  factures: {
    id: number; numero: string; client_id: number; date_emission: string; date_echeance: string;
    montant_ttc: number; escompte_taux: number; objet: string;
  }[];
  avoirs: { id: number; numero: string; client_id: number; facture_id: number | null; date_emission: string; montant: number; motif: string }[];
  releves: { id: number; date_operation: string; libelle: string; montant: number; reference_banque: string }[];
  lettrages: { id: number; releve_id: number | null; facture_id: number | null; avoir_id: number | null; montant_affecte: number; date_lettrage: string }[];
  verite: { releve_id: number; factures: string[]; avoirs: string[]; type_ecart: TypeEcart; montant_ecart: number; categorie: string; niveau: Niveau }[];
}

// ---------- internal mutable model ----------
interface C { idx: number; raison: string; nomCourt: string; siren: string; ville: string; alias: string[] }
interface F { seq: number; client: C; emission: string; echeance: string; ttc: number; escompte: number; objet: string; numero: string }
interface A { seq: number; client: C; facture: F | null; date: string; montant: number; motif: string; numero: string }
interface R { seq: number; date: string; label: () => string; montant: number; ref: string }
interface L { releve: R | null; facture: F | null; avoir: A | null; montant: number; date: string }
interface T { releve: R; factures: F[]; avoirs: A[]; type: TypeEcart; categorie: string; niveau: Niveau }

// ---------- helpers ----------
export function addDays(iso: string, n: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);

export function normaliser(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9& ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const euros = (cents: number) => Math.round(cents) / 100;

export function generateDataset(seed = DEFAULT_SEED): Dataset {
  const rng = new Rng(seed);
  const clients: C[] = [];
  const factures: F[] = [];
  const avoirs: A[] = [];
  const releves: R[] = [];
  const lettrages: L[] = [];
  const truths: T[] = [];
  let seq = 0;
  const refsBanque = new Set<string>();

  // ---------- clients ----------
  const noms = new Set<string>();
  const sirens = new Set<string>();
  while (clients.length < 80) {
    const nom = rng.pick(NOMS);
    const act = rng.pick(ACTIVITES);
    const p = rng.int(0, 3);
    let base =
      p === 0 ? `${act} ${nom}` :
      p === 1 ? `${nom} & Fils` :
      p === 2 ? `${act} ${nom}-${rng.pick(NOMS)}` :
                `${nom} ${act}`;
    if (noms.has(normaliser(base))) continue;
    noms.add(normaliser(base));
    const raison = rng.chance(0.75) ? `${base} ${rng.pick(FORMES)}` : base;
    let siren: string;
    do siren = String(rng.int(100_000_000, 999_999_999)); while (sirens.has(siren));
    sirens.add(siren);
    const alias: string[] = [];
    if (rng.chance(0.35)) {
      const initiales = base.split(/[\s-]+/).filter((w) => w !== "&").map((w) => normaliser(w)[0]).join("");
      alias.push(
        rng.pick([
          `Groupe ${nom}`,
          `${nom} Holding`,
          `${initiales} ${rng.pick(["Services", "Distribution", "Gestion"])}`,
          `SCI ${nom}`,
        ]),
      );
    }
    clients.push({ idx: clients.length, raison, nomCourt: base, siren, ville: rng.pick(VILLES), alias });
  }

  // ---------- label rendering ----------
  const prefixe = () =>
    rng.pick(["VIR SEPA ", "VIR INST ", "VIREMENT DE ", "VIR RECU ", "VIR SEPA RECU /FRM "]);

  /** Payer name as it appears on the statement. */
  const nomBanque = (c: C, mode: "complet" | "bruite" | "alias"): string => {
    if (mode === "alias") return normaliser(rng.pick(c.alias));
    if (mode === "complet") return normaliser(c.raison);
    let n = normaliser(c.nomCourt);
    const forme = FORMES.find((f) => c.raison.endsWith(" " + f));
    if (forme && rng.chance(0.5)) n = `${forme} ${n}`;
    // Banks truncate the remitter name.
    const max = rng.int(14, 22);
    return n.length > max ? n.slice(0, max).trim() : n;
  };

  const numerote = (f: F) => {
    if (!f.numero) throw new Error("label rendered before invoice numbering");
    return f;
  };
  const refLongue = (f: F) => (numerote(f), rng.pick([`REF ${f.numero}`, `/REF/${f.numero}`, `FACTURE ${f.numero}`]));
  const refCourte = (f: F) => {
    numerote(f);
    const s = f.numero.slice(-4);
    const sansZero = s.replace(/^0+/, "");
    return rng.pick([`FACT ${sansZero}`, `F${sansZero}`, `FA2026${s}`, `/INV/${f.numero.slice(1)}`, `N FACT ${s}`, `REF F${sansZero}`]);
  };
  const refAvecFaute = (f: F) => {
    numerote(f);
    const s = f.numero.slice(-4).split("");
    // swap the last two digits, or bump one digit if they are equal
    if (s[2] !== s[3]) [s[2], s[3]] = [s[3]!, s[2]!];
    else s[3] = String((Number(s[3]) + 1) % 10);
    return rng.pick([`REF F2026-${s.join("")}`, `FACT ${s.join("").replace(/^0+/, "")}`]);
  };
  const suffixe = () => (rng.chance(0.3) ? " " + rng.pick(["REGLEMENT", "PAIEMENT FACTURE", "ECH " + rng.pick(["OCT", "NOV"]), "MERCI"]) : "");

  const montantAleatoire = () => Math.round(Math.exp(Math.log(150) + rng.next() * (Math.log(15000) - Math.log(150))) * 100);

  const nouvelleRefBanque = () => {
    let r: string;
    do r = "RB" + String(rng.int(1_000_000_000, 9_999_999_999)); while (refsBanque.has(r));
    refsBanque.add(r);
    return r;
  };
  const addReleve = (date: string, montant: number, label: () => string): R => {
    const r: R = { seq: seq++, date, montant, label, ref: nouvelleRefBanque() };
    releves.push(r);
    return r;
  };
  const addFacture = (client: C, emission: string, ttc: number, escompte = 0): F => {
    const f: F = {
      seq: seq++, client, emission, echeance: addDays(emission, rng.pick([30, 30, 45])),
      ttc, escompte, objet: rng.pick(OBJETS), numero: "",
    };
    factures.push(f);
    return f;
  };
  const addAvoir = (client: C, facture: F | null, date: string, montant: number): A => {
    const a: A = { seq: seq++, client, facture, date, montant, motif: rng.pick(MOTIFS_AVOIR), numero: "" };
    avoirs.push(a);
    return a;
  };

  // ---------- history: invoices, payments, credit notes ----------
  const debutAnnee = "2026-01-05";
  const finHistorique = "2026-10-31";
  for (const c of clients) {
    const n = rng.int(3, 10);
    for (let i = 0; i < n; i++) {
      const emission = addDays(debutAnnee, rng.int(0, daysBetween(debutAnnee, "2026-11-20")));
      const f = addFacture(c, emission, montantAleatoire(), rng.chance(0.1) ? 2 : 0);
      const datePaiement = addDays(f.echeance, rng.int(-15, 20));
      if (datePaiement > finHistorique || !rng.chance(0.9)) continue; // stays open
      const mode = rng.chance(0.7) ? "complet" : "bruite";
      const nom = nomBanque(c, mode);
      const pfx = prefixe();
      if (rng.chance(0.1)) {
        // credit note already applied: paid ttc - credit note
        const av = addAvoir(c, f, addDays(f.emission, rng.int(3, 15)), Math.round(f.ttc * rng.pick([0.05, 0.1, 0.2])));
        lettrages.push({ releve: null, facture: null, avoir: av, montant: av.montant, date: datePaiement });
        const r = addReleve(datePaiement, f.ttc - av.montant, () => `${pfx}${nom} ${refLongue(f)}`);
        lettrages.push({ releve: r, facture: f, avoir: null, montant: r.montant, date: datePaiement });
      } else if (rng.chance(0.08)) {
        // two instalments
        const p1 = Math.round(f.ttc * 0.6);
        let ref = ""; // rendered lazily: invoice numbers are assigned at the end
        const memo = () => (ref ||= refCourte(f));
        const r1 = addReleve(addDays(datePaiement, -20), p1, () => `${pfx}${nom} ACOMPTE ${memo()}`);
        const r2 = addReleve(datePaiement, f.ttc - p1, () => `${pfx}${nom} SOLDE ${memo()}`);
        lettrages.push({ releve: r1, facture: f, avoir: null, montant: p1, date: r1.date });
        lettrages.push({ releve: r2, facture: f, avoir: null, montant: f.ttc - p1, date: r2.date });
      } else {
        const longue = rng.chance(0.6);
        const sfx = suffixe();
        const r = addReleve(datePaiement, f.ttc, () => `${pfx}${nom} ${longue ? refLongue(f) : refCourte(f)}${sfx}`);
        lettrages.push({ releve: r, facture: f, avoir: null, montant: f.ttc, date: datePaiement });
      }
    }
  }
  // a few unapplied customer credits (not linked to an invoice)
  for (let i = 0; i < 5; i++) {
    const c = rng.pick(clients);
    addAvoir(c, null, addDays(debutAnnee, rng.int(60, 300)), rng.int(5000, 60000));
  }

  // ---------- eval scenarios (November statement lines, not yet matched) ----------
  const pool = rng.shuffle([...clients]);
  let poolIdx = 0;
  // Clients reserved by a scenario that must stay unambiguous: no later scenario touches them.
  const reserves = new Set<C>();
  const aDesFacturesOuvertes = (c: C) =>
    factures.some((f) => f.client === c && !lettrages.some((l) => l.facture === f));
  const prochainClient = (filtre: (c: C) => boolean = () => true): C => {
    for (let k = 0; k < pool.length; k++) {
      const c = pool[(poolIdx + k) % pool.length]!;
      if (!reserves.has(c) && filtre(c)) {
        poolIdx = (poolIdx + k + 1) % pool.length;
        return c;
      }
    }
    throw new Error("no client matches filter");
  };
  const dateReleve = () => addDays("2026-11-02", rng.int(0, 26));
  const factureOuverte = (c: C, avant: string, ttc = montantAleatoire(), escompte = 0) =>
    addFacture(c, addDays(avant, -rng.int(10, 60)), ttc, escompte);
  const scenario = (
    categorie: string, niveau: Niveau, type: TypeEcart, fs: F[], avs: A[], date: string, montant: number, label: () => string,
  ) => truths.push({ releve: addReleve(date, montant, label), factures: fs, avoirs: avs, type, categorie, niveau });

  const repeter = (n: number, fn: () => void) => { for (let i = 0; i < n; i++) fn(); };

  repeter(6, () => { // exact reference, exact amount, full name
    const c = prochainClient(); const d = dateReleve(); const f = factureOuverte(c, d);
    const nom = nomBanque(c, "complet"); const pfx = prefixe(); const sfx = suffixe();
    scenario("reference_exacte", "facile", "aucun", [f], [], d, f.ttc, () => `${pfx}${nom} REF ${f.numero}${sfx}`);
  });
  repeter(5, () => { // short reference format
    const c = prochainClient(); const d = dateReleve(); const f = factureOuverte(c, d);
    const nom = nomBanque(c, "bruite"); const pfx = prefixe();
    scenario("reference_courte", "facile", "aucun", [f], [], d, f.ttc, () => `${pfx}${nom} ${refCourte(f)}`);
  });
  repeter(4, () => { // typo in the reference
    const c = prochainClient(); const d = dateReleve(); const f = factureOuverte(c, d);
    const nom = nomBanque(c, "bruite"); const pfx = prefixe();
    scenario("reference_erronee", "moyen", "aucun", [f], [], d, f.ttc, () => `${pfx}${nom} ${refAvecFaute(f)}`);
  });
  repeter(6, () => { // no reference at all
    const c = prochainClient(); const d = dateReleve(); const f = factureOuverte(c, d);
    const nom = nomBanque(c, rng.chance(0.5) ? "complet" : "bruite"); const pfx = prefixe(); const sfx = suffixe();
    scenario("sans_reference", "moyen", "aucun", [f], [], d, f.ttc, () => `${pfx}${nom}${sfx}`);
  });
  repeter(5, () => { // payer is an alias (group, holding...)
    const c = prochainClient((x) => x.alias.length > 0); const d = dateReleve(); const f = factureOuverte(c, d);
    const nom = nomBanque(c, "alias"); const pfx = prefixe(); const avecRef = rng.chance(0.5);
    scenario("payeur_alias", "moyen", "aucun", [f], [], d, f.ttc, () => `${pfx}${nom}${avecRef ? " " + refCourte(f) : ""}`);
  });
  repeter(3, () => { // cheque deposit: amount is the only clue
    const c = prochainClient(); const d = dateReleve(); const f = factureOuverte(c, d);
    const num = rng.int(1_000_000, 9_999_999);
    scenario("montant_seul", "moyen", "aucun", [f], [], d, f.ttc, () => `REMISE CHQ N ${num}`);
  });
  repeter(6, () => { // one transfer settles 2 or 3 invoices
    const c = prochainClient(); const d = dateReleve();
    const fs = Array.from({ length: rng.chance(0.67) ? 3 : 2 }, () => factureOuverte(c, d));
    const total = fs.reduce((s, f) => s + f.ttc, 0);
    const nom = nomBanque(c, "bruite"); const pfx = prefixe(); const avecRefs = rng.chance(0.5);
    scenario("multi_factures", "piege", "aucun", fs, [], d, total,
      () => `${pfx}${nom} ${avecRefs ? fs.map((f) => "F" + f.numero.slice(-4).replace(/^0+/, "")).join(" ") : "REGLEMENT RELEVE " + rng.pick(["OCT", "SEPT"])}`);
  });
  repeter(4, (() => { let i = 0; return () => { // partial payment
    const avecRef = i++ < 2;
    // Without a reference, the customer must have no other open invoice,
    // otherwise nobody could tell which invoice the instalment is for.
    const c = prochainClient(avecRef ? undefined : (x) => !aDesFacturesOuvertes(x));
    if (!avecRef) reserves.add(c);
    const d = dateReleve(); const f = factureOuverte(c, d);
    const paye = Math.round(f.ttc * rng.pick([0.3, 0.4, 0.5, 0.6, 0.7]));
    const nom = nomBanque(c, "bruite"); const pfx = prefixe();
    scenario("paiement_partiel", avecRef ? "moyen" : "piege", "paiement_partiel", [f], [], d, paye,
      () => `${pfx}${nom}${avecRef ? " ACOMPTE " + refCourte(f) : ""}`);
  }; })());
  repeter(3, () => { // invoice already settled is paid a second time
    const deja = factures.filter((f) => lettrages.filter((l) => l.facture === f && l.releve).length === 1 && !avoirs.some((a) => a.facture === f));
    const f = rng.pick(deja); const d = dateReleve();
    const nom = nomBanque(f.client, "complet"); const pfx = prefixe();
    scenario("double_paiement", "piege", "double_paiement", [f], [], d, f.ttc, () => `${pfx}${nom} ${refLongue(f)}`);
  });
  repeter(3, (() => { let i = 0; return () => { // 2% early-payment discount taken
    const c = prochainClient(); const d = dateReleve();
    const f = addFacture(c, addDays(d, -rng.int(5, 9)), montantAleatoire(), 2);
    const paye = Math.round(f.ttc * 0.98);
    const nom = nomBanque(c, "bruite"); const pfx = prefixe(); const avecRef = i++ < 2;
    scenario("escompte", "piege", "escompte", [f], [], d, paye, () => `${pfx}${nom}${avecRef ? " " + refCourte(f) : ""}`);
  }; })());
  repeter(4, (() => { let i = 0; return () => { // customer deducts an unapplied credit note
    const c = prochainClient(); const d = dateReleve(); const f = factureOuverte(c, d);
    const av = addAvoir(c, f, addDays(f.emission, rng.int(2, 8)), Math.round(f.ttc * rng.pick([0.1, 0.15, 0.25])));
    const nom = nomBanque(c, "bruite"); const pfx = prefixe(); const avecRef = i++ % 2 === 0;
    scenario("avoir_deduit", "piege", "avoir", [f], [av], d, f.ttc - av.montant,
      () => `${pfx}${nom}${avecRef ? " " + refCourte(f) + " MOINS AVOIR" : ""}`);
  }; })());
  repeter(3, () => { // same amount open on two customers, no reference
    const a = prochainClient(); const b = prochainClient((x) => x !== a); const d = dateReleve();
    const ttc = montantAleatoire();
    const fa = factureOuverte(a, d, ttc); factureOuverte(b, d, ttc);
    const nom = nomBanque(a, "complet"); const pfx = prefixe();
    scenario("montant_ambigu", "piege", "aucun", [fa], [], d, ttc, () => `${pfx}${nom}`);
  });
  repeter(2, () => { // customer paid slightly too much
    const c = prochainClient(); const d = dateReleve(); const f = factureOuverte(c, d);
    const paye = f.ttc + rng.int(500, 5000);
    const nom = nomBanque(c, "bruite"); const pfx = prefixe();
    scenario("trop_percu", "moyen", "trop_percu", [f], [], d, paye, () => `${pfx}${nom} ${refCourte(f)}`);
  });

  // unrelated incoming lines, no truth (noise)
  for (const lib of ["VIR SEPA REMBOURSEMENT MUTUELLE", "INTERETS CREDITEURS T3", "VIR SEPA SUBVENTION FORMATION REGION", "VIR INST REMB TROP PERCU FOURNISSEUR", "VIR SEPA INDEMNITE ASSURANCE SINISTRE"]) {
    addReleve(dateReleve(), rng.int(2000, 300000), () => lib);
  }

  // ---------- numbering (chronological) and id assignment ----------
  const parDate = <X extends { seq: number }>(arr: X[], date: (x: X) => string) =>
    [...arr].sort((x, y) => (date(x) < date(y) ? -1 : date(x) > date(y) ? 1 : x.seq - y.seq));

  const fSorted = parDate(factures, (f) => f.emission);
  fSorted.forEach((f, i) => (f.numero = `F2026-${String(i + 1).padStart(4, "0")}`));
  const aSorted = parDate(avoirs, (a) => a.date);
  aSorted.forEach((a, i) => (a.numero = `AV2026-${String(i + 1).padStart(3, "0")}`));
  const rSorted = parDate(releves, (r) => r.date);

  const fId = new Map(fSorted.map((f, i) => [f, i + 1]));
  const aId = new Map(aSorted.map((a, i) => [a, i + 1]));
  const rId = new Map(rSorted.map((r, i) => [r, i + 1]));

  // remaining due per invoice from history (eval lines carry no lettrage)
  const resteDu = (f: F) =>
    f.ttc -
    lettrages.filter((l) => l.facture === f).reduce((s, l) => s + l.montant, 0) -
    lettrages.filter((l) => l.avoir && l.avoir.facture === f).reduce((s, l) => s + l.montant, 0);

  return {
    clients: clients.map((c) => ({
      id: c.idx + 1, code: `C${String(c.idx + 1).padStart(4, "0")}`, raison_sociale: c.raison,
      siren: c.siren, ville: c.ville, alias: c.alias,
    })),
    factures: fSorted.map((f) => ({
      id: fId.get(f)!, numero: f.numero, client_id: f.client.idx + 1, date_emission: f.emission,
      date_echeance: f.echeance, montant_ttc: euros(f.ttc), escompte_taux: f.escompte, objet: f.objet,
    })),
    avoirs: aSorted.map((a) => ({
      id: aId.get(a)!, numero: a.numero, client_id: a.client.idx + 1, facture_id: a.facture ? fId.get(a.facture)! : null,
      date_emission: a.date, montant: euros(a.montant), motif: a.motif,
    })),
    releves: rSorted.map((r) => ({
      id: rId.get(r)!, date_operation: r.date, libelle: r.label(), montant: euros(r.montant), reference_banque: r.ref,
    })),
    lettrages: lettrages.map((l, i) => ({
      id: i + 1, releve_id: l.releve ? rId.get(l.releve)! : null, facture_id: l.facture ? fId.get(l.facture)! : null,
      avoir_id: l.avoir ? aId.get(l.avoir)! : null, montant_affecte: euros(l.montant), date_lettrage: l.date,
    })),
    verite: truths
      .map((t) => ({
        releve_id: rId.get(t.releve)!, factures: t.factures.map((f) => f.numero).sort(), avoirs: t.avoirs.map((a) => a.numero),
        type_ecart: t.type,
        montant_ecart: euros(Math.abs(t.factures.reduce((s, f) => s + resteDu(f), 0) - t.releve.montant)),
        categorie: t.categorie, niveau: t.niveau,
      }))
      .sort((x, y) => x.releve_id - y.releve_id),
  };
}
