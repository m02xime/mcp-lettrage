// Recreates the schema and loads the synthetic dataset.
//   npm run db:seed            (default seed)
//   npm run db:seed -- 1234    (another seed)
import { readFile } from "node:fs/promises";
import { pool } from "../src/db/pool.js";
import { DEFAULT_SEED, generateDataset } from "../src/seed/generate.js";
import { loadDataset } from "../src/seed/load.js";

const seed = Number(process.argv[2] ?? DEFAULT_SEED);
const ds = generateDataset(seed);
const client = await pool.connect();
try {
  await client.query("BEGIN");
  await client.query(await readFile(new URL("../db/schema.sql", import.meta.url), "utf8"));
  await loadDataset(client, ds);
  await client.query("COMMIT");
} catch (e) {
  await client.query("ROLLBACK");
  throw e;
} finally {
  client.release();
}
console.log(
  `Seed ${seed}: ${ds.clients.length} clients, ${ds.factures.length} factures, ${ds.avoirs.length} avoirs, ` +
    `${ds.releves.length} lignes de relevé, ${ds.lettrages.length} lettrages, ${ds.verite.length} cas de vérité`,
);
await pool.end();
