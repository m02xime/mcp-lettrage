import type pg from "pg";
import type { Dataset } from "./generate.js";

async function insert(c: pg.ClientBase, table: string, rows: object[]) {
  if (rows.length === 0) return;
  const cols = Object.keys(rows[0]!);
  // Batch to stay far below the 65535 parameter limit.
  for (let i = 0; i < rows.length; i += 500) {
    const batch = rows.slice(i, i + 500) as Record<string, unknown>[];
    const params: unknown[] = [];
    const values = batch.map((r) => `(${cols.map((k) => `$${params.push(r[k])}`).join(",")})`);
    await c.query(`INSERT INTO ${table} (${cols.join(",")}) VALUES ${values.join(",")}`, params);
  }
  if (cols.includes("id")) {
    await c.query(`SELECT setval(pg_get_serial_sequence('${table}','id'), (SELECT max(id) FROM ${table}))`);
  }
}

export async function loadDataset(c: pg.ClientBase, ds: Dataset) {
  await insert(c, "clients", ds.clients);
  await insert(c, "factures", ds.factures);
  await insert(c, "avoirs", ds.avoirs);
  await insert(c, "releves_bancaires", ds.releves);
  await insert(c, "lettrages", ds.lettrages);
  await insert(c, "verite.rapprochements", ds.verite);
}
