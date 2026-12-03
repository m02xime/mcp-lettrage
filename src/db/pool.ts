import "../env.js";
import pg from "pg";

// numeric -> JS number (amounts are < 1e9 with 2 decimals, safe in float64).
pg.types.setTypeParser(1700, (v) => Number(v));
// date -> ISO string, avoids timezone shifts.
pg.types.setTypeParser(1082, (v) => v);

export function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set (copy .env.example to .env)");
  return url;
}

// DB_READ_ONLY=1 (hosted server): every session refuses writes, whatever the role's rights.
export const pool = new pg.Pool({
  connectionString: databaseUrl(),
  max: 5,
  ...(process.env.DB_READ_ONLY === "1" ? { options: "-c default_transaction_read_only=on" } : {}),
});
