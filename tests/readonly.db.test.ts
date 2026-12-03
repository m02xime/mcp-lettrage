// DB_READ_ONLY=1 makes every session refuse writes (used by the hosted server).
import "../src/env.js";
import { afterAll, describe, expect, it } from "vitest";

describe.skipIf(!process.env.DATABASE_URL)("DB_READ_ONLY", async () => {
  process.env.DB_READ_ONLY = "1";
  const { pool } = await import("../src/db/pool.js");
  afterAll(() => pool.end());
  it("reads but refuses writes", async () => {
    expect((await pool.query("SELECT count(*)::int AS n FROM clients")).rows[0].n).toBeGreaterThan(0);
    await expect(pool.query("UPDATE clients SET ville = ville WHERE id = 1")).rejects.toThrow();
  });
});

describe.skipIf(!process.env.DATABASE_URL)("seederSiVide", () => {
  it("leaves an already seeded database alone", async () => {
    const { seederSiVide } = await import("../src/seed/run.js");
    expect(await seederSiVide(process.env.DATABASE_URL!)).toBe(false);
  });
});
