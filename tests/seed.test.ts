import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DEFAULT_SEED, generateDataset, type Dataset } from "../src/seed/generate.js";

const hash = (ds: Dataset) => createHash("sha256").update(JSON.stringify(ds)).digest("hex");
const ds = generateDataset();
const cents = (x: number) => Math.round(x * 100);

/** Remaining due per invoice id, from history (lettrages). */
function resteDu(d: Dataset): Map<number, number> {
  const m = new Map(d.factures.map((f) => [f.id, cents(f.montant_ttc)]));
  for (const l of d.lettrages) {
    if (l.facture_id) m.set(l.facture_id, m.get(l.facture_id)! - cents(l.montant_affecte));
    if (l.avoir_id) {
      const a = d.avoirs.find((x) => x.id === l.avoir_id)!;
      if (a.facture_id) m.set(a.facture_id, m.get(a.facture_id)! - cents(l.montant_affecte));
    }
  }
  return m;
}

describe("generateDataset", () => {
  it("is deterministic for a given seed", () => {
    expect(hash(generateDataset(DEFAULT_SEED))).toBe(hash(ds));
    expect(hash(generateDataset(DEFAULT_SEED + 1))).not.toBe(hash(ds));
  });

  it("produces the expected eval scenarios", () => {
    const parCategorie = Object.fromEntries(
      [...new Set(ds.verite.map((v) => v.categorie))].map((c) => [c, ds.verite.filter((v) => v.categorie === c).length]),
    );
    expect(parCategorie).toEqual({
      reference_exacte: 6, reference_courte: 5, reference_erronee: 4, sans_reference: 6, payeur_alias: 5,
      montant_seul: 3, multi_factures: 6, paiement_partiel: 4, double_paiement: 3, escompte: 3,
      avoir_deduit: 4, montant_ambigu: 3, trop_percu: 2,
    });
  });

  it("keeps ids, numbers and labels consistent", () => {
    const numeros = new Set(ds.factures.map((f) => f.numero));
    const avoirs = new Set(ds.avoirs.map((a) => a.numero));
    for (const v of ds.verite) {
      v.factures.forEach((n) => expect(numeros.has(n)).toBe(true));
      v.avoirs.forEach((n) => expect(avoirs.has(n)).toBe(true));
      expect(ds.releves.find((r) => r.id === v.releve_id)).toBeDefined();
    }
    for (const r of ds.releves) {
      expect(r.libelle).toMatch(/^[A-Z0-9&/ -]+$/); // bank style: uppercase, no accents
    }
    expect(ds.factures.map((f) => f.numero)).toEqual([...ds.factures].sort((a, b) => a.date_emission.localeCompare(b.date_emission) || a.id - b.id).map((f) => f.numero));
  });

  it("ground truth: ecart = |remaining due - amount received| and matches the type", () => {
    const due = resteDu(ds);
    const idParNumero = new Map(ds.factures.map((f) => [f.numero, f.id]));
    for (const v of ds.verite) {
      const r = ds.releves.find((x) => x.id === v.releve_id)!;
      const totalDu = v.factures.reduce((s, n) => s + due.get(idParNumero.get(n)!)!, 0);
      expect(Math.abs(totalDu - cents(r.montant))).toBe(cents(v.montant_ecart));
      if (v.type_ecart === "aucun") expect(v.montant_ecart).toBe(0);
      else expect(v.montant_ecart).toBeGreaterThan(0);
      if (v.type_ecart === "double_paiement") expect(totalDu).toBe(0);
    }
  });

  it("history never leaves a negative balance", () => {
    for (const [, reste] of resteDu(ds)) expect(reste).toBeGreaterThanOrEqual(0);
  });

  it("trap cases are actually solvable / actually ambiguous", () => {
    const due = resteDu(ds);
    const ouvertes = ds.factures.filter((f) => due.get(f.id)! > 0);
    const montantDe = (v: Dataset["verite"][number]) => cents(ds.releves.find((r) => r.id === v.releve_id)!.montant);
    for (const v of ds.verite) {
      if (v.categorie === "montant_seul") {
        // amount is the only clue: it must point to exactly one open invoice
        expect(ouvertes.filter((f) => cents(f.montant_ttc) === montantDe(v)).map((f) => f.numero)).toEqual(v.factures);
      }
      if (v.categorie === "montant_ambigu") {
        // two customers owe exactly this amount; only the name disambiguates
        const memes = ouvertes.filter((f) => cents(f.montant_ttc) === montantDe(v));
        expect(memes).toHaveLength(2);
        expect(new Set(memes.map((f) => f.client_id)).size).toBe(2);
      }
      if (v.categorie === "paiement_partiel" && v.niveau === "piege") {
        // no reference: the target must be the customer's only open invoice
        const cible = ds.factures.find((f) => f.numero === v.factures[0])!;
        expect(ouvertes.filter((f) => f.client_id === cible.client_id).map((f) => f.numero)).toEqual(v.factures);
      }
      if (v.categorie === "multi_factures") {
        // no single open invoice equals the total
        expect(ouvertes.some((f) => cents(f.montant_ttc) === montantDe(v))).toBe(false);
      }
    }
  });
});
