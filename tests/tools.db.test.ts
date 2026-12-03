// Tool behaviour on the seeded database (run `npm run db:seed` first).
import "../src/env.js";
import { readdir, readFile } from "node:fs/promises";
import { afterAll, describe, expect, it } from "vitest";

const hasDb = !!process.env.DATABASE_URL;

it("tools never read the ground-truth schema", async () => {
  const dir = new URL("../src/tools/", import.meta.url);
  for (const f of await readdir(dir)) {
    expect(await readFile(new URL(f, dir), "utf8"), f).not.toMatch(/verite/i);
  }
});

describe.skipIf(!hasDb)("tools on seeded data", async () => {
  const { pool } = await import("../src/db/pool.js");
  const v1 = await import("../src/tools/v1.js");
  const v2 = await import("../src/tools/v2.js");
  afterAll(() => pool.end());

  const { rows: cas } = await pool.query(`SELECT * FROM verite.rapprochements ORDER BY releve_id`);
  type R2 = { candidats: { factures: string[]; type_ecart: string; montant_ecart: number; score: number }[] };

  it("v2 rapprocher_paiement: top candidate right on every truth case, v1 on far fewer", async () => {
    let ok1 = 0, ok2 = 0;
    for (const c of cas) {
      const r1 = (await v1.rapprocherPaiementV1.handler({ releve_id: c.releve_id })) as { candidats: { facture: string }[] };
      const r2 = (await v2.rapprocherPaiementV2.handler({ releve_id: c.releve_id })) as R2;
      const top = r2.candidats[0]!;
      if (top.factures.join("+") === c.factures.join("+") && top.type_ecart === c.type_ecart && Math.abs(top.montant_ecart - c.montant_ecart) < 0.01) ok2++;
      if (r1.candidats[0]?.facture === c.factures.join("+") && c.type_ecart === "aucun") ok1++;
    }
    expect(ok2).toBe(cas.length);
    expect(ok1).toBeLessThan(cas.length * 0.6);
  });

  it("v2 expliquer_ecart qualifies every truth case given the right invoices", async () => {
    for (const c of cas) {
      const r = (await v2.expliquerEcartV2.handler({ releve_id: c.releve_id, factures: c.factures })) as { type_ecart: string; montant_ecart: number; avoirs: string[] };
      expect(r.type_ecart, `releve ${c.releve_id}`).toBe(c.type_ecart);
      expect(r.montant_ecart).toBeCloseTo(c.montant_ecart, 2);
      if (c.type_ecart === "avoir") expect(r.avoirs).toEqual(c.avoirs);
    }
  });

  it("v2 accepts a raw label + amount instead of an id", async () => {
    const { rows } = await pool.query(`SELECT r.libelle, r.montant, v.factures FROM verite.rapprochements v JOIN releves_bancaires r ON r.id = v.releve_id WHERE v.categorie = 'reference_exacte' LIMIT 1`);
    const r = (await v2.rapprocherPaiementV2.handler({ libelle: rows[0].libelle, montant: rows[0].montant })) as R2;
    expect(r.candidats[0]!.factures).toEqual(rows[0].factures);
    expect(r.candidats[0]!.score).toBeGreaterThanOrEqual(0.8);
  });

  it("v2 chercher_factures: partial number and fuzzy customer name", async () => {
    const parNumero = (await v2.chercherFacturesV2.handler({ texte: "418" })) as { factures: { numero: string }[] };
    expect(parNumero.factures.map((f) => f.numero)).toEqual(["F2026-0418"]);
    const { rows } = await pool.query(`SELECT raison_sociale FROM clients WHERE id = 1`);
    const approx = rows[0].raison_sociale.toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "").slice(0, 14);
    const parNom = (await v2.chercherFacturesV2.handler({ texte: approx })) as { clients_reconnus?: { id: number }[] };
    expect(parNom.clients_reconnus?.[0]?.id).toBe(1);
  });

  it("v2 solde_client resolves a bank alias and lists unapplied credit notes", async () => {
    const { rows } = await pool.query(`SELECT c.code, c.alias[1] AS alias FROM clients c WHERE cardinality(alias) > 0 ORDER BY id LIMIT 1`);
    const r = (await v2.soldeClientV2.handler({ client: rows[0].alias.toUpperCase() })) as { client?: { code: string }; ambigu?: boolean };
    expect(r.ambigu ? "ambigu" : r.client?.code).toBe(rows[0].code);
    const { rows: av } = await pool.query(`SELECT c.code, a.numero FROM avoirs a JOIN clients c ON c.id = a.client_id
                                           WHERE NOT EXISTS (SELECT 1 FROM lettrages l WHERE l.avoir_id = a.id) LIMIT 1`);
    const s = (await v2.soldeClientV2.handler({ client: av[0].code })) as { avoirs_non_imputes: { numero: string }[] };
    expect(s.avoirs_non_imputes.map((a) => a.numero)).toContain(av[0].numero);
  });
});
