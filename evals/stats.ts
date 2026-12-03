import type { ConfigId, Execution } from "./agent.js";
import type { EvalCase } from "./cases.js";

const moyenne = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const ecartType = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = moyenne(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
};
const quantile = (xs: number[], q: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
};
const r = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;

export interface ResumeConfig {
  config: ConfigId;
  executions: number;
  passages: number;
  /** Pass rate over all runs, %. */
  reussite: number;
  /** Std dev of the per-pass pass rate across passes, percentage points. */
  reussite_ecart_type: number;
  reussite_par_niveau: Record<string, number>;
  score_moyen: number;
  /** Cases passed in every pass / in no pass: stability across reruns. */
  cas_toujours_reussis: number;
  cas_jamais_reussis: number;
  cas_instables: number;
  tokens_entree_moyen: number;
  tokens_sortie_moyen: number;
  tokens_cache_lus_moyen: number;
  cout_par_cas_usd: number | null;
  cout_total_usd: number | null;
  latence_p50_s: number;
  latence_p95_s: number;
  tours_moyen: number;
  appels_outils_moyen: number;
  /** % of runs where each tool was called at least once. */
  usage_outils: Record<string, number>;
  erreurs: Record<string, number>;
}

export function resumer(execs: Execution[], cas: EvalCase[]): ResumeConfig[] {
  const niveauDe = new Map(cas.map((c) => [c.id, c.niveau]));
  const configs = [...new Set(execs.map((e) => e.config))];
  return configs.map((config) => {
    const es = execs.filter((e) => e.config === config);
    const passages = [...new Set(es.map((e) => e.passage))].sort();
    const tauxParPassage = passages.map((p) => 100 * moyenne(es.filter((e) => e.passage === p).map((e) => +e.note.reussi)));
    const niveaux = [...new Set(cas.map((c) => c.niveau))];
    const parCas = new Map<string, boolean[]>();
    for (const e of es) parCas.set(e.cas, [...(parCas.get(e.cas) ?? []), e.note.reussi]);
    const couts = es.map((e) => e.cout_usd);
    const coutConnu = couts.every((c) => c !== null);
    const outils = [...new Set(es.flatMap((e) => e.outils_appeles))].sort();
    const erreurs: Record<string, number> = {};
    for (const e of es) if (e.erreur) erreurs[e.erreur] = (erreurs[e.erreur] ?? 0) + 1;
    return {
      config,
      executions: es.length,
      passages: passages.length,
      reussite: r(100 * moyenne(es.map((e) => +e.note.reussi))),
      reussite_ecart_type: r(ecartType(tauxParPassage)),
      reussite_par_niveau: Object.fromEntries(niveaux.map((n) => [n,
        r(100 * moyenne(es.filter((e) => niveauDe.get(e.cas) === n).map((e) => +e.note.reussi)))])),
      score_moyen: r(moyenne(es.map((e) => e.note.score)), 3),
      cas_toujours_reussis: [...parCas.values()].filter((v) => v.every(Boolean)).length,
      cas_jamais_reussis: [...parCas.values()].filter((v) => !v.some(Boolean)).length,
      cas_instables: [...parCas.values()].filter((v) => v.some(Boolean) && !v.every(Boolean)).length,
      tokens_entree_moyen: Math.round(moyenne(es.map((e) => e.usage.input + e.usage.cacheRead + e.usage.cacheWrite))),
      tokens_sortie_moyen: Math.round(moyenne(es.map((e) => e.usage.output))),
      tokens_cache_lus_moyen: Math.round(moyenne(es.map((e) => e.usage.cacheRead))),
      cout_par_cas_usd: coutConnu ? r(moyenne(couts as number[]), 4) : null,
      cout_total_usd: coutConnu ? r((couts as number[]).reduce((a, b) => a + b, 0), 2) : null,
      latence_p50_s: r(quantile(es.map((e) => e.latence_ms), 0.5) / 1000),
      latence_p95_s: r(quantile(es.map((e) => e.latence_ms), 0.95) / 1000),
      tours_moyen: r(moyenne(es.map((e) => e.tours))),
      appels_outils_moyen: r(moyenne(es.map((e) => e.outils_appeles.filter((o) => o !== "reponse_finale").length))),
      usage_outils: Object.fromEntries(outils.map((o) => [o, r(100 * moyenne(es.map((e) => +e.outils_appeles.includes(o))))])),
      erreurs,
    };
  });
}

/** Pass rate per category × config, for the README. */
export function parCategorie(execs: Execution[], cas: EvalCase[]): { categorie: string; niveau: string; n: number; taux: Record<string, number> }[] {
  const configs = [...new Set(execs.map((e) => e.config))];
  const categories = [...new Map(cas.map((c) => [c.categorie, c])).values()];
  return categories.map((c) => {
    const ids = new Set(cas.filter((x) => x.categorie === c.categorie).map((x) => x.id));
    return {
      categorie: c.categorie, niveau: c.niveau, n: ids.size,
      taux: Object.fromEntries(configs.map((cf) => [cf,
        r(100 * moyenne(execs.filter((e) => e.config === cf && ids.has(e.cas)).map((e) => +e.note.reussi)))])),
    };
  });
}

export function tableauMarkdown(resumes: ResumeConfig[], cats: ReturnType<typeof parCategorie>, model: string, effort: string): string {
  const cfg = resumes.map((x) => x.config);
  const ligne = (label: string, f: (x: ResumeConfig) => string) => `| ${label} | ${resumes.map(f).join(" | ")} |`;
  const usd = (x: number | null) => (x === null ? "n/a" : `$${x}`);
  return [
    `Model: \`${model}\`, effort \`${effort}\`, ${resumes[0]?.passages ?? 0} pass(es) × ${resumes[0] ? resumes[0].executions / Math.max(1, resumes[0].passages) : 0} cases per config.`,
    "",
    `| Metric | ${cfg.join(" | ")} |`,
    `|---|${cfg.map(() => "---:").join("|")}|`,
    ligne("**Pass rate**", (x) => `**${x.reussite} %** ± ${x.reussite_ecart_type}`),
    ...Object.keys(resumes[0]?.reussite_par_niveau ?? {}).map((n) => ligne(`↳ ${n}`, (x) => `${x.reussite_par_niveau[n]} %`)),
    ligne("Mean partial score", (x) => String(x.score_moyen)),
    ligne("Stable / unstable / never-passed cases", (x) => `${x.cas_toujours_reussis} / ${x.cas_instables} / ${x.cas_jamais_reussis}`),
    ligne("Input tokens / case", (x) => x.tokens_entree_moyen.toLocaleString("en")),
    ligne("Output tokens / case", (x) => x.tokens_sortie_moyen.toLocaleString("en")),
    ligne("Cost / case", (x) => usd(x.cout_par_cas_usd)),
    ligne("Latency p50 / p95", (x) => `${x.latence_p50_s} s / ${x.latence_p95_s} s`),
    ligne("Model turns / case", (x) => String(x.tours_moyen)),
    ligne("Tool calls / case", (x) => String(x.appels_outils_moyen)),
    ligne("Tools used (% of runs)", (x) => Object.entries(x.usage_outils).filter(([o]) => o !== "reponse_finale").map(([o, p]) => `${o} ${p}%`).join("<br>") || "–"),
    "",
    `| Category | Level | n | ${cfg.join(" | ")} |`,
    `|---|---|---:|${cfg.map(() => "---:").join("|")}|`,
    ...cats.map((c) => `| ${c.categorie} | ${c.niveau} | ${c.n} | ${cfg.map((k) => `${c.taux[k]} %`).join(" | ")} |`),
  ].join("\n");
}
