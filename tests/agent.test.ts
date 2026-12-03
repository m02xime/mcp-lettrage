// The eval loop, offline: a scripted fake replaces the Anthropic client.
import "../src/env.js";
import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, describe, expect, it } from "vitest";
import { construireCas } from "../evals/cases.js";
import { cout } from "../evals/pricing.js";
import { parCategorie, resumer, tableauMarkdown } from "../evals/stats.js";

const hasDb = !!process.env.DATABASE_URL;

function message(content: Anthropic.ContentBlock[], stop: Anthropic.StopReason, input = 1000, output = 100): Anthropic.Message {
  return {
    id: "msg", type: "message", role: "assistant", model: "claude-opus-5-5", content, stop_reason: stop, stop_sequence: null,
    usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: 500, cache_creation_input_tokens: 0 },
  } as unknown as Anthropic.Message;
}
const toolUse = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input }) as Anthropic.ToolUseBlock;
const texte = (t: string) => ({ type: "text", text: t, citations: null }) as Anthropic.TextBlock;

class FauxClient {
  appels: Anthropic.MessageCreateParamsNonStreaming[] = [];
  constructor(private script: Anthropic.Message[]) {}
  async create(p: Anthropic.MessageCreateParamsNonStreaming) {
    this.appels.push(structuredClone(p));
    const m = this.script.shift();
    if (!m) throw new Error("script épuisé");
    return m;
  }
}

describe("pricing", () => {
  it("prices Opus 5.5 tokens", () => {
    expect(cout("claude-opus-5-5", { input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 1e6 })).toBeCloseTo(4 + 20 + 0.2 + 5, 6);
    expect(cout("modele-inconnu", { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 })).toBeNull();
  });
});

describe.skipIf(!hasDb)("executerCas", async () => {
  const { executerCas, outilReponseFinale, versOutilApi } = await import("../evals/agent.js");
  const { toolsets } = await import("../src/tools/index.js");
  const { pool } = await import("../src/db/pool.js");
  afterAll(() => pool.end());
  const cas = construireCas().find((c) => c.categorie === "multi_factures")!;
  const opts = { model: "claude-opus-5-5", effort: "medium" as const, maxTours: 6 };
  const bonne = { ...cas.attendu, confiance: 0.9, justification: "somme de 3 factures" };

  it("runs tools against the DB, feeds results back, grades the final answer", async () => {
    const fake = new FauxClient([
      message([texte("Je cherche."), toolUse("t1", "rapprocher_paiement", { releve_id: cas.releve.id })], "tool_use"),
      message([toolUse("t2", "reponse_finale", bonne)], "tool_use", 3000, 200),
    ]);
    const e = await executerCas(fake, cas, "v2", 1, toolsets.v2, "sys", opts);
    expect(e.note.reussi).toBe(true);
    expect(e.outils_appeles).toEqual(["rapprocher_paiement", "reponse_finale"]);
    expect(e.tours).toBe(2);
    expect(e.usage).toEqual({ input: 4000, output: 300, cacheRead: 1000, cacheWrite: 0 });
    expect(e.cout_usd).toBeCloseTo((4000 * 4 + 300 * 20 + 1000 * 0.2) / 1e6, 9);
    // second request carries the real tool result, linked to the tool_use id
    const dernier = fake.appels[1]!.messages.at(-1)!;
    const res = (dernier.content as Anthropic.ToolResultBlockParam[])[0]!;
    expect(res).toMatchObject({ type: "tool_result", tool_use_id: "t1", is_error: false });
    expect(JSON.parse(res.content as string).candidats[0].factures).toEqual(cas.attendu.factures);
    // request shape: auto tool choice, explicit effort, caching, final-answer tool present
    expect(fake.appels[0]).toMatchObject({ tool_choice: { type: "auto" }, output_config: { effort: "medium" }, cache_control: { type: "ephemeral" } });
    expect(fake.appels[0]!.tools!.map((t) => (t as Anthropic.Tool).name)).toContain("reponse_finale");
  });

  it("nudges once when the model answers in prose, then gives up", async () => {
    const fake = new FauxClient([message([texte("C'est F2026-0001.")], "end_turn"), message([texte("Toujours F2026-0001.")], "end_turn")]);
    const e = await executerCas(fake, cas, "v1", 1, toolsets.v1, "sys", opts);
    expect(e.note).toMatchObject({ reussi: false, erreur: "pas de réponse finale" });
    expect(e.tours).toBe(2);
    expect(fake.appels[1]!.messages.at(-1)).toMatchObject({ role: "user", content: expect.stringContaining("reponse_finale") });
  });

  it("returns unknown tools and bad arguments as is_error results", async () => {
    const fake = new FauxClient([
      message([toolUse("a", "outil_fantome", {}), toolUse("b", "rapprocher_paiement", { releve_id: "pas un nombre" })], "tool_use"),
      message([toolUse("c", "reponse_finale", bonne)], "tool_use"),
    ]);
    const e = await executerCas(fake, cas, "v2", 1, toolsets.v2, "sys", opts);
    const results = fake.appels[1]!.messages.at(-1)!.content as Anthropic.ToolResultBlockParam[];
    expect(results.map((r) => r.is_error)).toEqual([true, true]);
    expect(e.note.reussi).toBe(true);
  });

  it("records refusals and API errors as failed runs instead of crashing", async () => {
    const refus = await executerCas(new FauxClient([message([], "refusal")]), cas, "v2", 1, toolsets.v2, "sys", opts);
    expect(refus).toMatchObject({ erreur: "refus du modèle", note: { reussi: false } });
    const panne = await executerCas(new FauxClient([]), cas, "v2", 1, toolsets.v2, "sys", opts);
    expect(panne.erreur).toMatch(/script épuisé/);
  });

  it("exposes valid JSON schemas to the API", () => {
    for (const t of [...toolsets.v1, ...toolsets.v2].map(versOutilApi)) {
      expect(t.input_schema).toMatchObject({ type: "object", additionalProperties: false });
      expect(t.input_schema).not.toHaveProperty("$schema");
    }
    expect(outilReponseFinale.strict).toBe(true);
    // strict schemas reject numeric bounds (API 400 seen in the first trial run)
    expect(JSON.stringify(outilReponseFinale.input_schema)).not.toMatch(/"(minimum|maximum)"/);
    expect(outilReponseFinale.input_schema.required).toEqual(
      expect.arrayContaining(["factures", "avoirs", "type_ecart", "montant_ecart", "confiance", "justification"]));
  });

  it("summarises runs per config with variance across passes", async () => {
    const tous = construireCas();
    const deux = tous.slice(0, 2);
    const ex = (casId: string, config: "v1" | "v2", passage: number, reussi: boolean) => ({
      cas: casId, config, passage, reponse: null, outils_appeles: ["rapprocher_paiement", "reponse_finale"], tours: 2,
      usage: { input: 100, output: 10, cacheRead: 0, cacheWrite: 0 }, cout_usd: 0.001, latence_ms: 1000 * passage,
      latence_api_ms: 900, stop_reasons: ["tool_use"],
      note: { reussi, score: reussi ? 1 : 0, factures_ok: reussi, type_ok: true, montant_ok: true, avoirs_ok: true, f1_factures: +reussi },
    });
    const execs = [
      ex(deux[0]!.id, "v2", 1, true), ex(deux[1]!.id, "v2", 1, true), ex(deux[0]!.id, "v2", 2, true), ex(deux[1]!.id, "v2", 2, false),
      ex(deux[0]!.id, "v1", 1, false), ex(deux[1]!.id, "v1", 1, false), ex(deux[0]!.id, "v1", 2, false), ex(deux[1]!.id, "v1", 2, false),
    ];
    const [v2, v1] = ["v2", "v1"].map((c) => resumer(execs, deux).find((r) => r.config === c)!);
    expect(v2).toMatchObject({ reussite: 75, cas_toujours_reussis: 1, cas_instables: 1, cas_jamais_reussis: 0, appels_outils_moyen: 1 });
    expect(v2!.reussite_ecart_type).toBeCloseTo(35.4, 1); // passes at 100 % and 50 %
    expect(v1).toMatchObject({ reussite: 0, cas_jamais_reussis: 2 });
    const md = tableauMarkdown(resumer(execs, deux), parCategorie(execs, deux), "claude-opus-5-5", "medium");
    expect(md).toContain("**Pass rate**");
  });
});
