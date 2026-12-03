// Remote MCP over Streamable HTTP, as claude.ai custom connectors use it.
import "../src/env.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const hasDb = !!process.env.DATABASE_URL;

describe.skipIf(!hasDb)("HTTP server", async () => {
  const { creerApp } = await import("../src/http.js");
  const { pool } = await import("../src/db/pool.js");
  let base = "";
  let fermer = () => {};
  beforeAll(async () => {
    const srv = creerApp({ HOST: "127.0.0.1", RATE_LIMIT_PER_MIN: "40" }).listen(0, "127.0.0.1");
    await new Promise((r) => srv.once("listening", r));
    base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    fermer = () => srv.close();
  });
  afterAll(async () => { fermer(); await pool.end(); });

  const connecter = async (chemin: string) => {
    const client = new Client({ name: "test-http", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(chemin, base)));
    return client;
  };

  it("serves tools v2 on /mcp and v1 on /v1/mcp", async () => {
    const v2 = await connecter("/mcp");
    expect((await v2.listTools()).tools).toHaveLength(5);
    const v1 = await connecter("/v1/mcp");
    expect((await v1.listTools()).tools).toHaveLength(4);
    await v2.close(); await v1.close();
  });

  it("answers a tool call end to end", async () => {
    const client = await connecter("/mcp");
    const r = await client.callTool({ name: "solde_client", arguments: { client: "GF SERVICES" } });
    expect(JSON.parse((r as { content: { text: string }[] }).content[0]!.text).client.code).toBe("C0029");
    await client.close();
  });

  it("exposes health, refuses GET on /mcp, rate-limits", async () => {
    expect(await (await fetch(`${base}/health`)).json()).toMatchObject({ ok: true });
    expect((await fetch(`${base}/mcp`)).status).toBe(405);
    const appel = () => fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    const statuts: number[] = [];
    for (let i = 0; i < 45; i++) statuts.push((await appel()).status);
    expect(statuts).toContain(429);
  });

  it("rejects unknown Host headers when ALLOWED_HOSTS is set", async () => {
    const srv = creerApp({ HOST: "0.0.0.0", ALLOWED_HOSTS: "lettrage.example.com" }).listen(0, "127.0.0.1");
    await new Promise((r) => srv.once("listening", r));
    const res = await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/health`);
    expect(res.status).toBe(403);
    srv.close();
  });
});
