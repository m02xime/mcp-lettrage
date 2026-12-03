#!/usr/bin/env node
// Remote MCP server (Streamable HTTP, stateless) so that anyone can connect
// their Claude to it by URL, with nothing to install:
//   POST /mcp      tools v2 (default)
//   POST /v1/mcp   tools v1, to compare
//   GET  /health   liveness + DB check
// Env: PORT (3000), HOST (0.0.0.0), ALLOWED_HOSTS (comma list, recommended in
// production), RATE_LIMIT_PER_MIN (60 per IP), DB_READ_ONLY=1, SEED_IF_EMPTY=1
// (load the synthetic dataset at startup when the database is empty, so the
// database never has to be exposed publicly to be seeded).
// No auth on purpose: the data is synthetic and every tool is read-only.
import "./env.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Request, Response, NextFunction } from "express";
import { pathToFileURL } from "node:url";
import { databaseUrl, pool } from "./db/pool.js";
import { seederSiVide } from "./seed/run.js";
import { creerServeur } from "./server.js";
import type { VersionOutils } from "./tools/index.js";

/** Fixed-window limiter per client IP; enough for a public demo. */
export function limiteur(parMinute: number) {
  const fenetres = new Map<string, { debut: number; n: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip ?? "inconnu";
    const now = Date.now();
    const f = fenetres.get(ip);
    if (!f || now - f.debut > 60_000) fenetres.set(ip, { debut: now, n: 1 });
    else if (++f.n > parMinute) {
      res.status(429).json({ jsonrpc: "2.0", error: { code: -32000, message: "Trop de requêtes, réessayer dans une minute" }, id: null });
      return;
    }
    if (fenetres.size > 10_000) fenetres.clear();
    next();
  };
}

export function creerApp(env = process.env) {
  const host = env.HOST ?? "0.0.0.0";
  const allowedHosts = env.ALLOWED_HOSTS?.split(",").map((h) => h.trim()).filter(Boolean);
  const app = createMcpExpressApp({ host, allowedHosts });
  app.set("trust proxy", 1); // behind the hosting provider's proxy: real client IP for the limiter

  const mcp = (version: VersionOutils) => async (req: Request, res: Response) => {
    // Stateless: a fresh server + transport per request, nothing shared between clients.
    const server = creerServeur(version);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => { void transport.close(); void server.close(); });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      console.error("mcp error", e);
      if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Erreur interne" }, id: null });
    }
  };
  const nonSupporte = (_req: Request, res: Response) =>
    res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Méthode non supportée (serveur sans session)" }, id: null });

  const limite = limiteur(Number(env.RATE_LIMIT_PER_MIN ?? 60));
  app.post("/mcp", limite, mcp("v2"));
  app.post("/v1/mcp", limite, mcp("v1"));
  app.get(["/mcp", "/v1/mcp"], nonSupporte);
  app.delete(["/mcp", "/v1/mcp"], nonSupporte);
  app.get("/health", async (_req, res) => {
    try {
      const { rows } = await pool.query(`SELECT count(*)::int AS n FROM releves_bancaires`);
      res.json({ ok: true, releves: rows[0].n });
    } catch {
      res.status(503).json({ ok: false });
    }
  });
  app.get("/", (_req, res) => {
    res.type("text").send("mcp-lettrage: remote MCP server. Connect Claude to <this URL>/mcp (tools v2) or /v1/mcp (tools v1).\nhttps://github.com/m02xime/mcp-lettrage\n");
  });
  return app;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.env.SEED_IF_EMPTY === "1") {
    console.log((await seederSiVide(databaseUrl())) ? "Base vide : jeu de données chargé" : "Base déjà chargée");
  }
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? "0.0.0.0";
  const httpServer = creerApp().listen(port, host, () => console.log(`mcp-lettrage HTTP sur http://${host}:${port}/mcp`));
  const stop = () => httpServer.close(() => void pool.end().then(() => process.exit(0)));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
