#!/usr/bin/env node
// MCP server (stdio). Tool version chosen by `--tools v1|v2` or TOOLS_VERSION (default v2).
//   node dist/server.js --tools v2
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { pathToFileURL } from "node:url";
import { pool } from "./db/pool.js";
import { executerOutil, toolsets, type VersionOutils } from "./tools/index.js";

export function creerServeur(version: VersionOutils): McpServer {
  const server = new McpServer({ name: "mcp-lettrage", version: `0.1.0-tools-${version}` });
  for (const tool of toolsets[version]) {
    server.registerTool(
      tool.name,
      { description: tool.description, inputSchema: tool.schema, annotations: { readOnlyHint: true } },
      async (args: unknown) => {
        const { ok, result } = await executerOutil(tool, args);
        return { content: [{ type: "text" as const, text: JSON.stringify(result) }], isError: !ok };
      },
    );
  }
  return server;
}

export function versionDepuisArgs(argv: string[], env = process.env): VersionOutils {
  const i = argv.indexOf("--tools");
  const v = (i >= 0 ? argv[i + 1] : env.TOOLS_VERSION) ?? "v2";
  if (v !== "v1" && v !== "v2") throw new Error(`Version d'outils inconnue : ${v} (v1 ou v2)`);
  return v;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const version = versionDepuisArgs(process.argv);
  const server = creerServeur(version);
  await server.connect(new StdioServerTransport());
  console.error(`mcp-lettrage: outils ${version} prêts (stdio)`); // stderr only
  const stop = async () => { await server.close(); await pool.end(); process.exit(0); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
