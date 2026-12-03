// End-to-end smoke test over real stdio, like Claude Desktop does it:
// spawns the server as a child process, lists tools, lists bank lines, matches one.
//   npm run smoke            (tsx, source)
//   npm run smoke -- dist    (compiled build, started from another cwd)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";

const racine = fileURLToPath(new URL("..", import.meta.url));
const dist = process.argv.includes("dist");
const transport = new StdioClientTransport({
  command: process.execPath,
  args: dist ? [`${racine}dist/server.js`, "--tools", "v2"] : ["--import", "tsx", "src/server.ts", "--tools", "v2"],
  cwd: dist ? process.env.TEMP ?? racine : racine, // dist: prove .env is found from any cwd
  stderr: "pipe",
  // The SDK passes only a safe subset of env vars to the child; forward DATABASE_URL
  // when it comes from the environment (CI) rather than from .env.
  env: { ...getDefaultEnvironment(), ...(process.env.DATABASE_URL ? { DATABASE_URL: process.env.DATABASE_URL } : {}) },
});

const client = new Client({ name: "smoke", version: "0" });
await client.connect(transport);
const { tools } = await client.listTools();
console.log("tools:", tools.map((t) => t.name).join(", "));
const texte = (r: unknown) => JSON.parse((r as { content: { text: string }[] }).content[0]!.text);
const liste = texte(await client.callTool({ name: "lister_releves_a_lettrer", arguments: { limite: 3 } }));
console.log("à lettrer:", liste.lignes.map((l: { releve_id: number; libelle: string }) => `#${l.releve_id} ${l.libelle}`));
const r = texte(await client.callTool({ name: "rapprocher_paiement", arguments: { releve_id: liste.lignes[0].releve_id } }));
console.log("meilleur candidat:", r.candidats[0]);
await client.close();
