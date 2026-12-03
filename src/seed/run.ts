// Shared by `npm run db:seed` and the hosted server's seed-if-empty startup step.
// Uses its own connection (not the pool): the pool may be read-only.
import pg from "pg";
import { readFile } from "node:fs/promises";
import { DEFAULT_SEED, generateDataset } from "./generate.js";
import { loadDataset } from "./load.js";

// db/schema.sql sits two levels up from both src/seed/ and dist/seed/.
const SCHEMA = new URL("../../db/schema.sql", import.meta.url);

export async function seeder(databaseUrl: string, seed = DEFAULT_SEED) {
  const ds = generateDataset(seed);
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query(await readFile(SCHEMA, "utf8"));
    await loadDataset(client, ds);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    await client.end();
  }
  return ds;
}

/** Seeds only when the tables are missing or empty. Returns true if it seeded. */
export async function seederSiVide(databaseUrl: string): Promise<boolean> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  let vide: boolean;
  try {
    const { rows } = await client.query(`SELECT to_regclass('public.releves_bancaires') IS NULL AS absente`);
    vide = rows[0].absente || (await client.query(`SELECT NOT EXISTS (SELECT 1 FROM releves_bancaires) AS vide`)).rows[0].vide;
  } finally {
    await client.end();
  }
  if (vide) await seeder(databaseUrl);
  return vide;
}
