import { readFile } from "node:fs/promises";
import { pool } from "../src/db/pool.js";

const sql = await readFile(new URL("../db/schema.sql", import.meta.url), "utf8");
await pool.query(sql);
const { rows } = await pool.query(
  `SELECT table_schema, table_name FROM information_schema.tables
    WHERE table_schema IN ('public','verite') ORDER BY 1, 2`,
);
console.log("Schema applied:", rows.map((r) => `${r.table_schema}.${r.table_name}`).join(", "));
await pool.end();
