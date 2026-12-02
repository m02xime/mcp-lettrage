// Checks that the database content matches the generator (run `npm run db:seed` first).
import "dotenv/config";
import { afterAll, describe, expect, it } from "vitest";
import { generateDataset } from "../src/seed/generate.js";

const hasDb = !!process.env.DATABASE_URL;

describe.skipIf(!hasDb)("seeded database", async () => {
  const { pool } = await import("../src/db/pool.js");
  afterAll(() => pool.end());
  const ds = generateDataset();

  it("row counts match the generator", async () => {
    const { rows } = await pool.query(`SELECT
      (SELECT count(*)::int FROM clients) clients, (SELECT count(*)::int FROM factures) factures,
      (SELECT count(*)::int FROM avoirs) avoirs, (SELECT count(*)::int FROM releves_bancaires) releves,
      (SELECT count(*)::int FROM lettrages) lettrages, (SELECT count(*)::int FROM verite.rapprochements) verite`);
    expect(rows[0]).toEqual({
      clients: ds.clients.length, factures: ds.factures.length, avoirs: ds.avoirs.length,
      releves: ds.releves.length, lettrages: ds.lettrages.length, verite: ds.verite.length,
    });
  });

  it("v_factures_solde agrees with the ground truth ecarts", async () => {
    const { rows } = await pool.query(`
      SELECT v.releve_id, v.montant_ecart,
             abs((SELECT sum(reste_du) FROM v_factures_solde s WHERE s.numero = ANY(v.factures)) - r.montant) AS calc
        FROM verite.rapprochements v JOIN releves_bancaires r ON r.id = v.releve_id`);
    for (const r of rows) expect(r.calc).toBeCloseTo(r.montant_ecart, 2);
  });
});
