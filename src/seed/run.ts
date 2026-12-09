// Shared by `npm run db:seed` and the hosted server's seed-if-empty startup step.
// Uses its own connection (not the pool): the pool may be read-only.
import pg from "pg";
import { readFile } from "node:fs/promises";
import { DEFAULT_SEED, generateDataset } from "./generate.js";
import { loadDataset } from "./load.js";

// db/schema.sql sits two levels up from both src/seed/ and dist/seed/.
const SCHEMA = new URL("../../db/schema.sql", import.meta.url);
// Any constant: serializes concurrent seeders (several serverless cold starts at once).
const SEED_LOCK = 4242_2026;

async function load(client: pg.ClientBase, seed: number) {
  const ds = generateDataset(seed);
  await client.query(await readFile(SCHEMA, "utf8"));
  await loadDataset(client, ds);
  return ds;
}

async function inTransaction<T>(databaseUrl: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("BEGIN");
    const r = await fn(client);
    await client.query("COMMIT");
    return r;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    await client.end();
  }
}

export async function seeder(databaseUrl: string, seed = DEFAULT_SEED) {
  return inTransaction(databaseUrl, async (c) => {
    await c.query("SELECT pg_advisory_xact_lock($1)", [SEED_LOCK]);
    return load(c, seed);
  });
}

/**
 * Seeds only when the tables are missing or empty. Returns true if it seeded.
 * The check and the load run under one advisory lock, so two instances starting
 * together cannot both seed (the second one waits, then sees the data).
 */
export async function seederSiVide(databaseUrl: string): Promise<boolean> {
  return inTransaction(databaseUrl, async (c) => {
    await c.query("SELECT pg_advisory_xact_lock($1)", [SEED_LOCK]);
    const { rows } = await c.query(`SELECT to_regclass('public.releves_bancaires') IS NULL AS absente`);
    const vide = rows[0].absente || (await c.query(`SELECT NOT EXISTS (SELECT 1 FROM releves_bancaires) AS vide`)).rows[0].vide;
    if (vide) await load(c, DEFAULT_SEED);
    return vide;
  });
}
