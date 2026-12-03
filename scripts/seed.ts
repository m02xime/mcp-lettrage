// Recreates the schema and loads the synthetic dataset.
//   npm run db:seed            (default seed)
//   npm run db:seed -- 1234    (another seed)
import "../src/env.js";
import { databaseUrl } from "../src/db/pool.js";
import { DEFAULT_SEED } from "../src/seed/generate.js";
import { seeder } from "../src/seed/run.js";

const seed = Number(process.argv[2] ?? DEFAULT_SEED);
const ds = await seeder(databaseUrl(), seed);
console.log(
  `Seed ${seed}: ${ds.clients.length} clients, ${ds.factures.length} factures, ${ds.avoirs.length} avoirs, ` +
    `${ds.releves.length} lignes de relevé, ${ds.lettrages.length} lettrages, ${ds.verite.length} cas de vérité`,
);
const { pool } = await import("../src/db/pool.js");
await pool.end();
