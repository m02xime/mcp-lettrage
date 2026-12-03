// Eval runner: Claude without tools vs tools v1 vs tools v2.
//   npm run evals -- --limit 5 --runs 1                 (trial)
//   npm run evals                                       (54 cases × 3 configs × 3 passes)
//   npm run evals -- --configs v2 --cases multi_factures-1,escompte-2 --runs 2
// Options: --configs sans_outil,v1,v2  --runs N  --limit N  --cases id,id  --concurrency N
//          --model ID (or EVAL_MODEL)  --effort low|medium|high|xhigh|max (or EVAL_EFFORT)
import "../src/env.js";
import Anthropic from "@anthropic-ai/sdk";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { pool } from "../src/db/pool.js";
import { toolsets } from "../src/tools/index.js";
import { executerCas, SYSTEME_COMMUN, type ConfigId, type Execution, type OptionsAgent } from "./agent.js";
import type { EvalCase } from "./cases.js";
import { exporterGrandLivre } from "./contexte.js";
import { parCategorie, resumer, tableauMarkdown } from "./stats.js";

const { values: a } = parseArgs({
  options: {
    configs: { type: "string", default: "sans_outil,v1,v2" },
    runs: { type: "string", default: "3" },
    limit: { type: "string" },
    cases: { type: "string" },
    concurrency: { type: "string", default: "4" },
    model: { type: "string", default: process.env.EVAL_MODEL || "claude-opus-5-5" },
    effort: { type: "string", default: process.env.EVAL_EFFORT || "medium" },
    "max-tours": { type: "string", default: "12" },
  },
});

const configs = a.configs!.split(",").map((s) => s.trim()) as ConfigId[];
for (const c of configs) if (!["sans_outil", "v1", "v2"].includes(c)) throw new Error(`config inconnue : ${c}`);
const opts: OptionsAgent = { model: a.model!, effort: a.effort as OptionsAgent["effort"], maxTours: Number(a["max-tours"]) };

let cas: EvalCase[] = (await readFile(new URL("./cases.jsonl", import.meta.url), "utf8"))
  .trim().split("\n").map((l) => JSON.parse(l));
if (a.cases) { const ids = new Set(a.cases.split(",")); cas = cas.filter((c) => ids.has(c.id)); }
if (a.limit) {
  // Spread the limit across levels instead of taking only the easy cases first.
  const n = Number(a.limit);
  const pas = cas.length / n;
  cas = Array.from({ length: Math.min(n, cas.length) }, (_, i) => cas[Math.floor(i * pas)]!);
}

// The tools read the live DB: refuse to run if it does not hold the seed the cases come from.
for (const c of cas) {
  const { rows } = await pool.query(`SELECT libelle, montant FROM releves_bancaires WHERE id = $1`, [c.releve.id]);
  if (rows[0]?.libelle !== c.releve.libelle || rows[0]?.montant !== c.releve.montant) {
    throw new Error(`La base ne correspond pas aux cas (${c.id}). Lancer : npm run db:seed`);
  }
}

const grandLivre = configs.includes("sans_outil") ? await exporterGrandLivre() : "";
const systemes: Record<ConfigId, string> = {
  sans_outil: `${SYSTEME_COMMUN}\n\nTu n'as pas accès à la base : voici l'export complet du grand livre clients au ${"2026-11-30"}.\n\n${grandLivre}`,
  v1: SYSTEME_COMMUN,
  v2: SYSTEME_COMMUN,
};
const outilsDe = (c: ConfigId) => (c === "sans_outil" ? [] : toolsets[c]);

const client = new Anthropic({ maxRetries: 4 });
const passages = Number(a.runs);
const taches: { cas: EvalCase; config: ConfigId; passage: number }[] = [];
for (let p = 1; p <= passages; p++) for (const config of configs) for (const c of cas) taches.push({ cas: c, config, passage: p });

const horodatage = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const dossier = new URL(`./results/${horodatage}/`, import.meta.url);
await mkdir(dossier, { recursive: true });
console.log(`${taches.length} exécutions (${cas.length} cas × ${configs.join("/")} × ${passages} passage(s)), modèle ${opts.model}, effort ${opts.effort}`);

const executions: Execution[] = [];
let suivant = 0;
let abandon: string | undefined;
const debut = Date.now();
async function travailleur() {
  while (suivant < taches.length && !abandon) {
    const t = taches[suivant++]!;
    const e = await executerCas(client.messages, t.cas, t.config, t.passage, outilsDe(t.config), systemes[t.config], opts);
    // A malformed request or bad credentials fails every run the same way: stop instead of burning the queue.
    if (/^(BadRequestError|AuthenticationError|PermissionDeniedError|NotFoundError)/.test(e.erreur ?? "")) abandon = e.erreur;
    executions.push(e);
    const ok = e.note.reussi ? "✓" : "✗";
    console.log(`[${executions.length}/${taches.length}] ${ok} ${t.config.padEnd(10)} p${t.passage} ${t.cas.id.padEnd(20)} ` +
      `${(e.latence_ms / 1000).toFixed(1)}s ${e.outils_appeles.join(">") || "-"}${e.erreur ? `  (${e.erreur})` : ""}`);
  }
}
await Promise.all(Array.from({ length: Number(a.concurrency) }, travailleur));
await pool.end();
if (abandon) {
  console.error(`\nRun interrompu, requête rejetée par l'API : ${abandon}`);
  process.exit(1);
}

executions.sort((x, y) => x.config.localeCompare(y.config) || x.passage - y.passage || x.cas.localeCompare(y.cas));
const resumes = resumer(executions, cas);
const cats = parCategorie(executions, cas);
const md = tableauMarkdown(resumes, cats, opts.model, opts.effort);
await writeFile(new URL("runs.jsonl", dossier), executions.map((e) => JSON.stringify(e)).join("\n") + "\n");
await writeFile(new URL("summary.json", dossier), JSON.stringify({
  date: new Date().toISOString(), model: opts.model, effort: opts.effort, passages, cas: cas.map((c) => c.id),
  duree_s: Math.round((Date.now() - debut) / 1000), resumes, par_categorie: cats,
}, null, 2));
await writeFile(new URL("summary.md", dossier), md + "\n");
console.log("\n" + md + `\n\nRésultats : evals/results/${horodatage}/`);
