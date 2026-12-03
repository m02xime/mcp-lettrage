// MCP protocol level: tools listed with JSON schemas, calls return JSON text, errors are flagged.
import "../src/env.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, describe, expect, it } from "vitest";

const hasDb = !!process.env.DATABASE_URL;

describe.skipIf(!hasDb)("MCP server", async () => {
  const { creerServeur, versionDepuisArgs } = await import("../src/server.js");
  const { pool } = await import("../src/db/pool.js");
  afterAll(() => pool.end());

  async function connecter(version: "v1" | "v2") {
    const [c, s] = InMemoryTransport.createLinkedPair();
    await creerServeur(version).connect(s);
    const client = new Client({ name: "test", version: "0" });
    await client.connect(c);
    return client;
  }
  const texte = (r: unknown) => JSON.parse((r as { content: { text: string }[] }).content[0]!.text);

  it("exposes 4 tools in v1 and 5 in v2, with JSON schemas", async () => {
    const v1 = await (await connecter("v1")).listTools();
    const v2 = await (await connecter("v2")).listTools();
    expect(v1.tools.map((t) => t.name).sort()).toEqual(["chercher_factures", "expliquer_ecart", "rapprocher_paiement", "solde_client"]);
    expect(v2.tools.map((t) => t.name).sort()).toEqual(
      ["chercher_factures", "expliquer_ecart", "lister_releves_a_lettrer", "rapprocher_paiement", "solde_client"]);
    const rp = v2.tools.find((t) => t.name === "rapprocher_paiement")!;
    expect(rp.inputSchema.properties).toHaveProperty("releve_id");
    expect(rp.annotations?.readOnlyHint).toBe(true);
  });

  it("calls a tool end to end", async () => {
    const client = await connecter("v2");
    const { rows } = await pool.query(`SELECT releve_id, factures FROM verite.rapprochements WHERE categorie = 'multi_factures' LIMIT 1`);
    const r = await client.callTool({ name: "rapprocher_paiement", arguments: { releve_id: rows[0].releve_id } });
    expect(r.isError).toBeFalsy();
    expect(texte(r).candidats[0].factures).toEqual(rows[0].factures);
  });

  it("returns errors as isError results instead of crashing", async () => {
    const client = await connecter("v2");
    const r = await client.callTool({ name: "rapprocher_paiement", arguments: { releve_id: 999999 } });
    expect(r.isError).toBe(true);
    expect(texte(r).erreur).toMatch(/introuvable/);
  });

  it("parses the tools version", () => {
    expect(versionDepuisArgs(["node", "s", "--tools", "v1"], {})).toBe("v1");
    expect(versionDepuisArgs(["node", "s"], { TOOLS_VERSION: "v1" })).toBe("v1");
    expect(versionDepuisArgs(["node", "s"], {})).toBe("v2");
    expect(() => versionDepuisArgs(["node", "s", "--tools", "v3"], {})).toThrow();
  });
});
