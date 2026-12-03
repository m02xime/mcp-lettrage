// One eval run = one agent conversation on one bank line, with a manual tool loop
// so that every turn, tool call, token and millisecond is measured.
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { ToolDef } from "../src/tools/common.js";
import { executerOutil } from "../src/tools/index.js";
import type { EvalCase } from "./cases.js";
import { noter, REPONSE_FINALE_DESCRIPTION, reponseFinaleSchema, type Note } from "./grade.js";
import { cout, usageVide, type Usage } from "./pricing.js";

export type ConfigId = "sans_outil" | "v1" | "v2";

/** The subset of the SDK the loop needs: lets tests plug in a scripted fake. */
export interface CreateurMessages {
  create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>;
}

export interface OptionsAgent {
  model: string;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  maxTours: number;
}

export interface Execution {
  cas: string;
  config: ConfigId;
  passage: number;
  note: Note;
  reponse: unknown;
  outils_appeles: string[];
  tours: number;
  usage: Usage;
  cout_usd: number | null;
  latence_ms: number;
  latence_api_ms: number;
  stop_reasons: string[];
  erreur?: string;
}

const DATE_REFERENCE = "2026-11-30";

export const SYSTEME_COMMUN = `Tu es l'assistant comptable chargé du lettrage bancaire d'une PME française (date du jour : ${DATE_REFERENCE}).
Pour chaque ligne de relevé bancaire reçue, tu identifies les factures clients qu'elle règle et tu qualifies l'écart éventuel.

Règles :
- Les numéros de facture ont la forme F2026-0418, les avoirs AV2026-012. Les libellés bancaires sont tronqués et abrégés ; une référence peut contenir une faute de frappe ; le payeur peut être une holding ou un sigle.
- type_ecart : "aucun" (le montant solde exactement les factures), "paiement_partiel", "trop_percu", "escompte" (escompte pour paiement anticipé prévu sur la facture), "avoir" (le client a déduit un avoir non imputé), "double_paiement" (facture déjà soldée payée une seconde fois), "inconnu".
- montant_ecart = |reste dû total des factures retenues − montant reçu| (pour un double paiement, c'est donc le montant reçu ; pour un avoir, le montant de l'avoir).
- Termine TOUJOURS en appelant l'outil reponse_finale, une seule fois. Ta réponse n'est évaluée que par cet appel.`;

// Keywords strict tool schemas reject. The range is still enforced when grading (zod).
const NON_STRICT = new Set(["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength", "maxLength", "minItems", "maxItems"]);
const sansContraintes = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sansContraintes)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => !NON_STRICT.has(k)).map(([k, x]) => [k, sansContraintes(x)]))
  : v;

export const outilReponseFinale: Anthropic.Tool = {
  name: "reponse_finale",
  description: REPONSE_FINALE_DESCRIPTION,
  strict: true,
  input_schema: versJsonSchema(reponseFinaleSchema, { strict: true }),
};

export function versJsonSchema(schema: z.ZodObject, { strict = false } = {}): Anthropic.Tool.InputSchema {
  const { $schema: _ignore, ...js } = z.toJSONSchema(schema) as Record<string, unknown>;
  const out = { ...js, type: "object", additionalProperties: false };
  return (strict ? sansContraintes(out) : out) as Anthropic.Tool.InputSchema;
}

export const versOutilApi = (t: ToolDef): Anthropic.Tool => ({
  name: t.name,
  description: t.description,
  input_schema: versJsonSchema(t.schema),
});

export function messageUtilisateur(cas: EvalCase): string {
  const r = cas.releve;
  return `Ligne de relevé à lettrer :\n- releve_id : ${r.id}\n- date : ${r.date}\n- libellé : ${r.libelle}\n- montant reçu : ${r.montant.toFixed(2)} €`;
}

export async function executerCas(
  client: CreateurMessages,
  cas: EvalCase,
  config: ConfigId,
  passage: number,
  outils: ToolDef[],
  systeme: string,
  opts: OptionsAgent,
): Promise<Execution> {
  const tools = [...outils.map(versOutilApi), outilReponseFinale];
  const parNom = new Map(outils.map((t) => [t.name, t]));
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: messageUtilisateur(cas) }];
  const usage = usageVide();
  const outilsAppeles: string[] = [];
  const stopReasons: string[] = [];
  let reponse: unknown;
  let latenceApi = 0;
  let tours = 0;
  let relance = false;
  let erreur: string | undefined;
  const debut = performance.now();

  try {
    while (tours < opts.maxTours) {
      tours++;
      const t0 = performance.now();
      const res = await client.create({
        model: opts.model,
        max_tokens: 16000,
        system: systeme,
        tools,
        tool_choice: { type: "auto" },
        output_config: { effort: opts.effort },
        cache_control: { type: "ephemeral" },
        messages,
      });
      latenceApi += performance.now() - t0;
      usage.input += res.usage.input_tokens;
      usage.output += res.usage.output_tokens;
      usage.cacheRead += res.usage.cache_read_input_tokens ?? 0;
      usage.cacheWrite += res.usage.cache_creation_input_tokens ?? 0;
      stopReasons.push(res.stop_reason ?? "null");

      if (res.stop_reason === "refusal") { erreur = "refus du modèle"; break; }
      if (res.stop_reason === "max_tokens") { erreur = "max_tokens atteint"; break; }
      messages.push({ role: "assistant", content: res.content });

      const appels = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
      if (!appels.length) {
        // auto tool_choice: the model may answer in prose. One reminder, then give up.
        if (relance) break;
        relance = true;
        messages.push({ role: "user", content: "Enregistre ta conclusion en appelant l'outil reponse_finale." });
        continue;
      }
      const finale = appels.find((a) => a.name === "reponse_finale");
      for (const a of appels) outilsAppeles.push(a.name);
      if (finale) { reponse = finale.input; break; }

      const resultats: Anthropic.ToolResultBlockParam[] = await Promise.all(
        appels.map(async (a) => {
          const outil = parNom.get(a.name);
          const { ok, result } = outil
            ? await executerOutil(outil, a.input)
            : { ok: false, result: { erreur: `Outil inconnu : ${a.name}` } };
          return { type: "tool_result" as const, tool_use_id: a.id, content: JSON.stringify(result), is_error: !ok };
        }),
      );
      messages.push({ role: "user", content: resultats });
    }
    if (reponse === undefined && !erreur) erreur = tours >= opts.maxTours ? "trop de tours" : "pas de réponse finale";
  } catch (e) {
    erreur = e instanceof Error ? `${e.constructor.name}: ${e.message}` : String(e);
  }

  return {
    cas: cas.id, config, passage, note: noter(cas, reponse), reponse,
    outils_appeles: outilsAppeles, tours, usage, cout_usd: cout(opts.model, usage),
    latence_ms: Math.round(performance.now() - debut), latence_api_ms: Math.round(latenceApi),
    stop_reasons: stopReasons, erreur,
  };
}
