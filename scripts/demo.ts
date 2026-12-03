// Replays the Claude Desktop demo script against the real MCP server over stdio,
// without any LLM call: shows what Claude would get back from each tool.
//   npm run demo            (tools v2)
//   npm run demo -- v1      (same lines against tools v1)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";

const version = process.argv.includes("v1") ? "v1" : "v2";
const client = new Client({ name: "demo", version: "0" });
await client.connect(new StdioClientTransport({
  command: process.execPath,
  args: ["--import", "tsx", "src/server.ts", "--tools", version],
  cwd: fileURLToPath(new URL("..", import.meta.url)),
  stderr: "ignore",
}));
const appeler = async (name: string, args: Record<string, unknown>) => {
  const r = await client.callTool({ name, arguments: args });
  return JSON.parse((r as { content: { text: string }[] }).content[0]!.text);
};
const titre = (t: string) => console.log(`\n── ${t}`);
const { tools } = await client.listTools();
console.log(`Serveur mcp-lettrage, outils ${version} : ${tools.map((t) => t.name).join(", ")}`);

if (version === "v2") {
  titre("1. Paiements non lettrés (lister_releves_a_lettrer)");
  const l = await appeler("lister_releves_a_lettrer", { limite: 5 });
  for (const x of l.lignes) console.log(`   #${x.releve_id} ${x.date} ${String(x.montant).padStart(10)} €  ${x.libelle}`);
}

// Demo lines from the default seed (docs/claude-desktop.md); ids looked up once.
const { pool } = await import("../src/db/pool.js");
const lignesDemo = ["VIR SEPA MARTIN & FILS F549 F505 F469", "VIR RECU COUVERTURE MICHE", "VIR INST GF SERVICES N FACT 0510"];
const { rows } = await pool.query(`SELECT id, libelle FROM releves_bancaires WHERE libelle = ANY($1)`, [lignesDemo]);
await pool.end();
const ids = new Map<string, number>(lignesDemo.map((lib) => {
  const r = rows.find((x) => x.libelle === lib);
  if (!r) throw new Error(`Ligne de démo absente : ${lib} (lancer npm run db:seed)`);
  return [lib, r.id];
}));

for (const [lib, id] of ids) {
  titre(`rapprocher_paiement : ${lib}`);
  const r = await appeler("rapprocher_paiement", { releve_id: id });
  const cands = r.candidats ?? [];
  if (!cands.length) console.log("   aucun candidat");
  for (const c of cands.slice(0, 2)) {
    const f = c.factures ?? [c.facture];
    console.log(`   ${f.join(" + ")}${c.avoirs?.length ? " − " + c.avoirs.join(", ") : ""}  score ${c.score}` +
      `${c.type_ecart ? `  écart ${c.type_ecart} ${c.montant_ecart} €` : ""}`);
    for (const raison of c.raisons ?? []) console.log(`      · ${raison}`);
  }
  if (r.conseil) console.log(`   conseil : ${r.conseil}`);
  if (version === "v2" && cands[0]?.type_ecart && cands[0].type_ecart !== "aucun") {
    const e = await appeler("expliquer_ecart", { releve_id: id, factures: cands[0].factures, avoirs: cands[0].avoirs });
    console.log(`   expliquer_ecart → ${e.type_ecart} ${e.montant_ecart} € : ${e.explication}\n   écriture : ${e.ecriture_suggeree}`);
  }
}

if (version === "v2") {
  titre("solde_client : GF SERVICES");
  const s = await appeler("solde_client", { client: "GF SERVICES" });
  console.log(`   ${s.client.code} ${s.client.raison_sociale} (alias ${s.client.alias.join(", ")}) · encours ${s.encours} € · ${s.factures_ouvertes.length} facture(s) ouverte(s)`);
}
await client.close();
process.exit(0);
