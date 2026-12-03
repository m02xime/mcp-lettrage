// v2: what the evals pushed v1 towards.
// - parses dirty bank labels (6 reference formats, bank prefixes, keywords)
// - fuzzy payer -> customer matching (pg_trgm + unaccent, incl. aliases)
// - tolerant references (one typo / swapped digits)
// - multi-invoice payments (subset sum), early-payment discount, credit notes,
//   double payments, partial payments, overpayments
// - explained scores and compact, structured outputs
// - descriptions that tell the agent when to use which tool
import { z } from "zod";
import { pool } from "../db/pool.js";
import {
  analyserLibelle, cents, combinaisons, defineTool, eur, referenceProche, sequenceDe,
} from "./common.js";

type TypeEcart = "aucun" | "paiement_partiel" | "double_paiement" | "escompte" | "avoir" | "trop_percu" | "inconnu";

interface Facture {
  id: number; numero: string; client_id: number; client: string; date_emission: string; date_echeance: string;
  montant_ttc: number; reste_du: number; escompte_taux: number;
}
interface Avoir { id: number; numero: string; client_id: number; facture_id: number | null; montant: number }
interface ClientProbable { id: number; code: string; raison_sociale: string; score: number }

const SELECT_FACTURES = `
  SELECT f.id, f.numero, f.client_id, c.raison_sociale AS client, f.date_emission, f.date_echeance,
         f.montant_ttc, f.reste_du, f.escompte_taux
    FROM v_factures_solde f JOIN clients c ON c.id = f.client_id`;

const AVOIRS_NON_IMPUTES = `
  SELECT a.id, a.numero, a.client_id, a.facture_id, a.montant FROM avoirs a
   WHERE NOT EXISTS (SELECT 1 FROM lettrages l WHERE l.avoir_id = a.id)`;

async function identifierClients(nom: string, seuil = 0.35): Promise<ClientProbable[]> {
  if (nom.replace(/[^A-Z]/g, "").length < 3) return [];
  const { rows } = await pool.query(
    `SELECT id, code, raison_sociale, round(score::numeric, 2)::float AS score FROM (
       SELECT c.id, c.code, c.raison_sociale,
              GREATEST(
                word_similarity($1, unaccent(upper(c.raison_sociale))),
                similarity($1, unaccent(upper(c.raison_sociale))),
                COALESCE((SELECT max(GREATEST(word_similarity($1, unaccent(upper(a))), similarity($1, unaccent(upper(a)))))
                            FROM unnest(c.alias) a), 0)
              ) AS score
         FROM clients c) s
      WHERE score >= $2 ORDER BY score DESC LIMIT 3`,
    [nom, seuil],
  );
  return rows;
}

async function chargerLigne(args: { releve_id?: number; libelle?: string; montant?: number; date?: string }) {
  if (args.releve_id !== undefined) {
    const { rows } = await pool.query(
      `SELECT id, date_operation AS date, libelle, montant,
              EXISTS (SELECT 1 FROM lettrages l WHERE l.releve_id = r.id) AS deja_lettree
         FROM releves_bancaires r WHERE id = $1`,
      [args.releve_id],
    );
    if (!rows[0]) throw new Error(`Ligne de relevé ${args.releve_id} introuvable`);
    return rows[0] as { id: number | null; date: string | null; libelle: string; montant: number; deja_lettree: boolean };
  }
  if (!args.libelle || args.montant === undefined) throw new Error("Fournir releve_id, ou libelle + montant");
  return { id: null, date: args.date ?? null, libelle: args.libelle, montant: args.montant, deja_lettree: false };
}

interface Candidat {
  factures: string[]; avoirs: string[]; score: number; type_ecart: TypeEcart; montant_ecart: number;
  client: string; raisons: string[];
}

// ---------------------------------------------------------------------------

export const rapprocherPaiementV2 = defineTool({
  name: "rapprocher_paiement",
  description:
    "Point d'entrée pour lettrer une ligne de relevé bancaire. Analyse le libellé (références de facture " +
    "même tronquées ou mal tapées, nom du payeur même abrégé ou via un alias/holding) et le montant, puis renvoie " +
    "les meilleures hypothèses classées : une facture, plusieurs factures payées en un virement, ou une facture " +
    "avec un écart (escompte, avoir déduit, paiement partiel, trop-perçu, double paiement). Chaque candidat " +
    "porte un score 0-1, le type et le montant de l'écart, et les raisons du score. Score ≥ 0,8 : rapprochement " +
    "fiable. Entre 0,5 et 0,8 : vérifier avec solde_client ou expliquer_ecart. Fournir releve_id si la ligne " +
    "est en base, sinon libelle + montant.",
  schema: z.object({
    releve_id: z.number().int().optional().describe("Id de la ligne de relevé"),
    libelle: z.string().optional().describe("Libellé brut, si pas de releve_id"),
    montant: z.number().optional().describe("Montant reçu en euros, si pas de releve_id"),
    date: z.string().optional().describe("Date d'opération AAAA-MM-JJ"),
  }),
  handler: async (args) => {
    const ligne = await chargerLigne(args);
    const m = cents(ligne.montant);
    const analyse = analyserLibelle(ligne.libelle);
    const clients = await identifierClients(analyse.payeur);
    const scoreClient = new Map(clients.map((c) => [c.id, c.score]));

    // Invoices pointed to by an exact reference.
    const parRef = analyse.references.length
      ? (await pool.query<Facture>(`${SELECT_FACTURES} WHERE right(f.numero, 4)::int = ANY($1::int[])`, [analyse.references])).rows
      : [];
    // All invoices of the probable customers (open or not: needed to spot double payments).
    const idsClients = [...new Set([...clients.map((c) => c.id)])];
    const duClient = idsClients.length
      ? (await pool.query<Facture>(`${SELECT_FACTURES} WHERE f.client_id = ANY($1::int[])`, [idsClients])).rows
      : [];
    // No name and no reference (cheque deposit...): the amount is the only clue.
    const parMontant = !idsClients.length && !parRef.length
      ? (await pool.query<Facture>(
          `${SELECT_FACTURES} WHERE f.reste_du > 0
             AND (f.reste_du = $1 OR (f.escompte_taux > 0 AND round(f.reste_du * (1 - f.escompte_taux / 100), 2) = $1))`,
          [ligne.montant],
        )).rows
      : [];

    // A reference whose amount does not fit is probably a typo: look at open invoices
    // with the exact amount and a nearby number, whoever the customer is.
    const refIncoherente = analyse.references.length > 0 && !parRef.some((f) => cents(f.reste_du) === m);
    const prochesMontant = refIncoherente
      ? (await pool.query<Facture>(`${SELECT_FACTURES} WHERE f.reste_du = $1`, [ligne.montant])).rows
          .filter((f) => analyse.references.some((r) => referenceProche(r, sequenceDe(f.numero))))
      : [];

    const toutes = new Map<number, Facture>();
    for (const f of [...parRef, ...duClient, ...parMontant, ...prochesMontant]) toutes.set(f.id, f);
    const clientIds = [...new Set([...toutes.values()].map((f) => f.client_id))];
    const avoirs = clientIds.length
      ? (await pool.query<Avoir>(`${AVOIRS_NON_IMPUTES} AND a.client_id = ANY($1::int[])`, [clientIds])).rows
      : [];

    const refsExactes = new Set(parRef.map((f) => f.id));
    const candidats: Candidat[] = [];

    for (const f of toutes.values()) {
      const raisons: string[] = [];
      let score = 0;
      const seq = sequenceDe(f.numero);
      if (refsExactes.has(f.id)) { score += 0.4; raisons.push(`référence ${f.numero} dans le libellé`); }
      else if ((scoreClient.has(f.client_id) || prochesMontant.includes(f)) && analyse.references.some((r) => referenceProche(r, seq))) {
        score += 0.2; raisons.push(`référence proche de ${f.numero} (faute de frappe probable)`);
      }
      const sc = scoreClient.get(f.client_id);
      if (sc !== undefined) { score += 0.3 * sc; raisons.push(`payeur « ${analyse.payeur} » ≈ ${f.client} (similarité ${sc})`); }

      const reste = cents(f.reste_du);
      const ttc = cents(f.montant_ttc);
      let type: TypeEcart | null = null;
      let avoirsUtilises: string[] = [];
      if (reste > 0 && m === reste) { score += 0.35; type = "aucun"; raisons.push("montant = reste dû"); }
      else if (reste > 0 && f.escompte_taux > 0 && Math.abs(m - Math.round(reste * (1 - f.escompte_taux / 100))) <= 1) {
        score += 0.3; type = "escompte"; raisons.push(`montant = reste dû moins escompte de ${f.escompte_taux} %`);
      } else if (reste > 0 && avoirs.some((a) => (a.facture_id === f.id || (a.facture_id === null && a.client_id === f.client_id)) && reste - cents(a.montant) === m)) {
        const a = avoirs.find((x) => (x.facture_id === f.id || (x.facture_id === null && x.client_id === f.client_id)) && reste - cents(x.montant) === m)!;
        score += 0.3; type = "avoir"; avoirsUtilises = [a.numero]; raisons.push(`montant = reste dû moins avoir ${a.numero} non imputé`);
      } else if (reste === 0 && m === ttc) {
        score += 0.25; type = "double_paiement"; raisons.push("facture déjà soldée, même montant : paiement en double");
      } else if (reste > 0 && m < reste) {
        score += analyse.mots_cles.includes("ACOMPTE") ? 0.2 : 0.1; type = "paiement_partiel";
        raisons.push(`montant inférieur au reste dû (${eur(reste)} €)`);
      } else if (reste > 0 && m > reste && m - reste <= Math.max(reste * 0.02, 5000)) {
        score += 0.15; type = "trop_percu"; raisons.push(`montant supérieur de ${eur(m - reste)} € au reste dû`);
      } else if (refsExactes.has(f.id)) {
        type = "inconnu"; raisons.push(`montant incohérent avec ${f.numero} (reste dû ${eur(reste)} €)`);
      }
      if (type === null) continue;
      if (parMontant.length && !refsExactes.has(f.id) && sc === undefined) {
        score += parMontant.length === 1 ? 0.45 : 0.2;
        raisons.push(parMontant.length === 1 ? "seule facture ouverte de ce montant" : `${parMontant.length} factures ouvertes de ce montant`);
      }
      const avoirTotal = avoirsUtilises.length ? cents(avoirs.find((a) => a.numero === avoirsUtilises[0])!.montant) : 0;
      candidats.push({
        factures: [f.numero], avoirs: avoirsUtilises, score, type_ecart: type,
        montant_ecart: type === "avoir" ? eur(avoirTotal) : eur(Math.abs(reste - m)), client: f.client, raisons,
      });
    }

    // One transfer for several open invoices of the same customer.
    for (const cid of clientIds) {
      const ouvertes = [...toutes.values()].filter((f) => f.client_id === cid && f.reste_du > 0);
      for (const combo of combinaisons(ouvertes, (f) => cents(f.reste_du), m, 4)) {
        const nums = combo.map((f) => f.numero).sort();
        const sc = scoreClient.get(cid) ?? 0;
        const refsCouvertes = combo.filter((f) => refsExactes.has(f.id)).length;
        const raisons = [`somme de ${combo.length} factures = montant reçu`];
        if (sc) raisons.push(`payeur ≈ ${combo[0]!.client} (similarité ${sc})`);
        if (refsCouvertes) raisons.push(`${refsCouvertes} référence(s) du libellé incluses`);
        candidats.push({
          factures: nums, avoirs: [], type_ecart: "aucun", montant_ecart: 0, client: combo[0]!.client,
          score: 0.45 + 0.3 * sc + (refsCouvertes === combo.length ? 0.3 : 0.1 * refsCouvertes), raisons,
        });
      }
    }

    candidats.sort((a, b) => b.score - a.score);
    const top = candidats.slice(0, 5).map((c) => ({ ...c, score: Math.min(0.99, Math.round(c.score * 100) / 100) }));
    return {
      ligne: { id: ligne.id, date: ligne.date, libelle: ligne.libelle, montant: ligne.montant, deja_lettree: ligne.deja_lettree },
      analyse: { payeur: analyse.payeur || null, references: analyse.references, canal: analyse.canal, mots_cles: analyse.mots_cles },
      clients_probables: clients,
      candidats: top,
      conseil: !top.length
        ? "Aucun candidat : chercher avec chercher_factures (nom approchant, montant avec tolérance) ou solde_client."
        : top[0]!.score >= 0.8 && (top.length === 1 || top[0]!.score - top[1]!.score >= 0.15)
          ? "Premier candidat fiable."
          : "Plusieurs hypothèses proches : départager avec solde_client ou expliquer_ecart.",
    };
  },
});

// ---------------------------------------------------------------------------

export const chercherFacturesV2 = defineTool({
  name: "chercher_factures",
  description:
    "Recherche de factures avec filtres combinables. `texte` accepte un numéro complet ou partiel (F2026-0418, 418) " +
    "ou un nom de client approximatif (recherche floue, alias compris). `montant` + `tolerance` pour chercher un " +
    "montant proche. Renvoie numéro, client, dates, TTC, reste dû, taux d'escompte et statut. Utile quand " +
    "rapprocher_paiement ne trouve rien ou pour vérifier une hypothèse.",
  schema: z.object({
    texte: z.string().optional().describe("Numéro de facture (même partiel) ou nom de client approximatif"),
    client_code: z.string().optional().describe("Code client exact, ex. C0042"),
    montant: z.number().optional().describe("Montant TTC ou reste dû recherché, en euros"),
    tolerance: z.number().optional().describe("Tolérance sur le montant, en euros (défaut 0,01)"),
    statut: z.enum(["ouverte", "soldee", "toutes"]).optional().describe("Défaut : toutes"),
    date_min: z.string().optional(),
    date_max: z.string().optional(),
    limite: z.number().int().max(50).optional(),
  }),
  handler: async ({ texte, client_code, montant, tolerance, statut, date_min, date_max, limite }) => {
    const refs = texte ? analyserLibelle(texte).references : [];
    const nombres = texte ? [...texte.matchAll(/\d{1,4}/g)].map((x) => Number(x[0])) : [];
    const seqs = [...new Set([...refs, ...(texte && /^\s*\d{1,4}\s*$/.test(texte) ? nombres : [])])];
    const clients = texte && !seqs.length ? await identifierClients(analyserLibelle(texte).payeur || texte.toUpperCase(), 0.4) : [];
    const tol = tolerance ?? 0.01;
    const { rows } = await pool.query(
      `${SELECT_FACTURES.replace("SELECT f.id,", "SELECT c.code AS client_code, f.id,")}
        WHERE ($1::int[] IS NULL OR right(f.numero, 4)::int = ANY($1))
          AND ($2::int[] IS NULL OR f.client_id = ANY($2))
          AND ($3::text IS NULL OR c.code = $3)
          AND ($4::numeric IS NULL OR abs(f.montant_ttc - $4) <= $5 OR abs(f.reste_du - $4) <= $5)
          AND ($6::text = 'toutes' OR ($6 = 'ouverte' AND f.reste_du > 0) OR ($6 = 'soldee' AND f.reste_du = 0))
          AND ($7::date IS NULL OR f.date_emission >= $7)
          AND ($8::date IS NULL OR f.date_emission <= $8)
        ORDER BY f.date_emission DESC LIMIT $9`,
      [seqs.length ? seqs : null, clients.length ? clients.map((c) => c.id) : null, client_code ?? null,
       montant ?? null, tol, statut ?? "toutes", date_min ?? null, date_max ?? null, limite ?? 20],
    );
    if (texte && !seqs.length && !clients.length) return { factures: [], note: `Aucun client ne ressemble à « ${texte} »` };
    return {
      factures: rows.map((f) => ({
        numero: f.numero, client_code: f.client_code, client: f.client, emission: f.date_emission, echeance: f.date_echeance,
        ttc: f.montant_ttc, reste_du: f.reste_du, escompte_taux: f.escompte_taux || undefined,
        statut: f.reste_du === 0 ? "soldee" : f.reste_du < f.montant_ttc ? "partielle" : "ouverte",
      })),
      clients_reconnus: clients.length ? clients : undefined,
    };
  },
});

// ---------------------------------------------------------------------------

export const soldeClientV2 = defineTool({
  name: "solde_client",
  description:
    "Situation d'un client : encours, factures ouvertes (avec retard et escompte), avoirs non imputés, " +
    "derniers paiements reçus. `client` accepte le code (C0042), la raison sociale, un nom abrégé ou un alias " +
    "vu sur un relevé (ex. « GROUPE MARTIN »). Utile pour départager des candidats ou repérer un avoir à déduire.",
  schema: z.object({ client: z.string().describe("Code client, raison sociale ou nom approchant") }),
  handler: async ({ client }) => {
    let cands: ClientProbable[];
    if (/^C\d{4}$/i.test(client.trim())) {
      cands = (await pool.query(`SELECT id, code, raison_sociale, 1.0::float AS score FROM clients WHERE code = upper($1)`, [client.trim()])).rows;
    } else {
      cands = await identifierClients(analyserLibelle(client).payeur || client.toUpperCase(), 0.3);
    }
    if (!cands.length) return { erreur: `Aucun client ne ressemble à « ${client} »` };
    if (cands.length > 1 && cands[0]!.score - cands[1]!.score < 0.1) {
      return { ambigu: true, clients_possibles: cands, note: "Préciser avec le code client." };
    }
    const c = cands[0]!;
    const [info, factures, avoirs, paiements] = await Promise.all([
      pool.query(`SELECT code, raison_sociale, siren, ville, alias FROM clients WHERE id = $1`, [c.id]),
      pool.query(`SELECT numero, date_emission, date_echeance, montant_ttc, reste_du, escompte_taux,
                         GREATEST(0, DATE '2026-11-30' - date_echeance) AS jours_retard
                    FROM v_factures_solde WHERE client_id = $1 AND reste_du > 0 ORDER BY date_emission`, [c.id]),
      pool.query(`${AVOIRS_NON_IMPUTES} AND a.client_id = $1`, [c.id]),
      pool.query(`SELECT r.date_operation, r.libelle, r.montant, array_agg(f.numero ORDER BY f.numero) AS factures
                    FROM lettrages l JOIN releves_bancaires r ON r.id = l.releve_id JOIN factures f ON f.id = l.facture_id
                   WHERE f.client_id = $1 GROUP BY r.id ORDER BY r.date_operation DESC LIMIT 5`, [c.id]),
    ]);
    const du = factures.rows.reduce((s, f) => s + cents(f.reste_du), 0);
    const credit = avoirs.rows.reduce((s, a) => s + cents(a.montant), 0);
    return {
      client: { ...info.rows[0], score_correspondance: c.score },
      encours: eur(du), avoirs_disponibles: eur(credit), solde_net: eur(du - credit),
      factures_ouvertes: factures.rows.map((f) => ({
        numero: f.numero, emission: f.date_emission, echeance: f.date_echeance, ttc: f.montant_ttc, reste_du: f.reste_du,
        escompte_taux: f.escompte_taux || undefined, jours_retard: f.jours_retard || undefined,
      })),
      avoirs_non_imputes: avoirs.rows.map((a) => ({ numero: a.numero, montant: a.montant, facture_id: a.facture_id })),
      derniers_paiements: paiements.rows,
    };
  },
});

// ---------------------------------------------------------------------------

export const expliquerEcartV2 = defineTool({
  name: "expliquer_ecart",
  description:
    "Qualifie l'écart entre un paiement et une ou plusieurs factures : aucun, paiement_partiel, trop_percu, " +
    "escompte (taux prévu sur la facture), avoir (avoir non imputé du client qui couvre exactement l'écart), " +
    "double_paiement (factures déjà soldées). Renvoie le type, le montant de l'écart (|reste dû − montant reçu|), " +
    "une explication et l'écriture à passer. À appeler pour confirmer un candidat dont l'écart n'est pas nul.",
  schema: z.object({
    releve_id: z.number().int().optional().describe("Id de la ligne de relevé"),
    montant: z.number().optional().describe("Montant reçu, si pas de releve_id"),
    factures: z.array(z.string()).min(1).describe("Numéros des factures, ex. [\"F2026-0418\"]"),
    avoirs: z.array(z.string()).optional().describe("Avoirs que le client a déduits, si connus"),
  }),
  handler: async ({ releve_id, montant, factures, avoirs }) => {
    const ligne = await chargerLigne({ releve_id, libelle: "(montant fourni)", montant });
    const m = cents(ligne.montant);
    const fs = (await pool.query<Facture>(`${SELECT_FACTURES} WHERE f.numero = ANY($1)`, [factures])).rows;
    const inconnues = factures.filter((n) => !fs.some((f) => f.numero === n));
    if (inconnues.length) return { erreur: `Factures inconnues : ${inconnues.join(", ")}` };
    const du = fs.reduce((s, f) => s + cents(f.reste_du), 0);
    const ttc = fs.reduce((s, f) => s + cents(f.montant_ttc), 0);
    const diff = du - m;
    const res = (type: TypeEcart, ecart: number, explication: string, ecriture: string, avoirsUtilises: string[] = []) => ({
      type_ecart: type, montant_ecart: eur(ecart), reste_du_total: eur(du), montant_recu: eur(m),
      avoirs: avoirsUtilises, explication, ecriture_suggeree: ecriture,
    });

    if (du === 0 && m === ttc) {
      return res("double_paiement", m, `Factures déjà soldées : le client a payé ${eur(m)} € une seconde fois.`,
        "Ne pas lettrer sur la facture ; enregistrer un trop-perçu client et proposer remboursement ou imputation.");
    }
    if (diff === 0) return res("aucun", 0, "Le montant reçu solde exactement les factures.", "Lettrage total.");

    const clientIds = [...new Set(fs.map((f) => f.client_id))];
    const dispo = (await pool.query<Avoir>(`${AVOIRS_NON_IMPUTES} AND a.client_id = ANY($1::int[])`, [clientIds])).rows;
    const choisis = avoirs?.length ? dispo.filter((a) => avoirs.includes(a.numero)) : [];
    if (choisis.length && choisis.reduce((s, a) => s + cents(a.montant), 0) === diff) {
      return res("avoir", diff, `Le client a déduit ${choisis.map((a) => a.numero).join(", ")}.`,
        "Lettrer paiement + avoir(s) sur la facture.", choisis.map((a) => a.numero));
    }
    const avoirExact = dispo.find((a) => cents(a.montant) === diff && (a.facture_id === null || fs.some((f) => f.id === a.facture_id)));
    if (avoirExact) {
      return res("avoir", diff, `L'écart correspond exactement à l'avoir ${avoirExact.numero} non imputé.`,
        "Lettrer paiement + avoir sur la facture.", [avoirExact.numero]);
    }
    const escompte = fs.reduce((s, f) => s + (f.escompte_taux > 0 ? Math.round(cents(f.reste_du) * f.escompte_taux / 100) : 0), 0);
    if (escompte > 0 && Math.abs(diff - escompte) <= 1) {
      return res("escompte", diff, "Le client a appliqué l'escompte pour paiement anticipé prévu sur la facture.",
        "Lettrer la facture ; passer l'escompte accordé en charge financière (665).");
    }
    if (diff > 0) {
      return res("paiement_partiel", diff, `Il reste ${eur(diff)} € à payer.`, "Lettrage partiel ; relancer le solde.");
    }
    return res("trop_percu", -diff, `Le client a payé ${eur(-diff)} € de trop.`,
      "Lettrer la facture ; enregistrer le trop-perçu (rembourser ou imputer sur une prochaine facture).");
  },
});

// ---------------------------------------------------------------------------

export const listerRelevesALettrerV2 = defineTool({
  name: "lister_releves_a_lettrer",
  description:
    "Liste les lignes de relevé bancaire reçues et pas encore lettrées (id, date, libellé, montant), " +
    "des plus anciennes aux plus récentes. Point de départ d'une session de lettrage : enchaîner ensuite " +
    "rapprocher_paiement sur chaque releve_id.",
  schema: z.object({
    date_min: z.string().optional().describe("AAAA-MM-JJ"),
    date_max: z.string().optional().describe("AAAA-MM-JJ"),
    limite: z.number().int().max(100).optional().describe("Défaut 20"),
  }),
  handler: async ({ date_min, date_max, limite }) => {
    const { rows } = await pool.query(
      `SELECT id AS releve_id, date_operation AS date, libelle, montant FROM releves_bancaires r
        WHERE NOT EXISTS (SELECT 1 FROM lettrages l WHERE l.releve_id = r.id)
          AND ($1::date IS NULL OR date_operation >= $1) AND ($2::date IS NULL OR date_operation <= $2)
        ORDER BY date_operation, id LIMIT $3`,
      [date_min ?? null, date_max ?? null, limite ?? 20],
    );
    return { lignes: rows, nombre: rows.length };
  },
});

export const outilsV2 = [rapprocherPaiementV2, chercherFacturesV2, soldeClientV2, expliquerEcartV2, listerRelevesALettrerV2];
