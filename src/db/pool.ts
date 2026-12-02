import "dotenv/config";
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

export const pool = new pg.Pool({ connectionString: databaseUrl(), max: 5 });
