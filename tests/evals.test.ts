import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { construireCas, PIEGES, serialiser, type EvalCase } from "../evals/cases.js";
import { noter } from "../evals/grade.js";

describe("evals/cases.jsonl", () => {
  it("is in sync with the generator (run `npm run evals:cases` if not)", async () => {
    const fichier = await readFile(new URL("../evals/cases.jsonl", import.meta.url), "utf8");
    expect(fichier.replace(/\r\n/g, "\n")).toBe(serialiser(construireCas()));
  });

  it("has ~50 cases, unique ids, every category documented", () => {
    const cas = construireCas();
    expect(cas.length).toBeGreaterThanOrEqual(50);
    expect(new Set(cas.map((c) => c.id)).size).toBe(cas.length);
    for (const c of cas) expect(PIEGES[c.categorie], c.categorie).toBeTruthy();
    expect(cas.map((c) => c.niveau)).toEqual([...cas.map((c) => c.niveau)].sort((a, b) =>
      ["facile", "moyen", "piege"].indexOf(a) - ["facile", "moyen", "piege"].indexOf(b)));
  });
});

describe("noter", () => {
  const cas: EvalCase = {
    id: "multi_factures-1", niveau: "piege", categorie: "multi_factures", piege: "",
    releve: { id: 1, date: "2026-11-10", libelle: "VIR X", montant: 300 },
    attendu: { factures: ["F2026-0001", "F2026-0002", "F2026-0003"], avoirs: [], type_ecart: "aucun", montant_ecart: 0 },
  };
  const rep = (p: Partial<Record<string, unknown>> = {}) => ({
    factures: ["F2026-0003", "F2026-0001", "F2026-0002"], avoirs: [], type_ecart: "aucun", montant_ecart: 0,
    confiance: 0.9, justification: "ok", ...p,
  });

  it("passes an exact answer, whatever the order or case of invoice numbers", () => {
    expect(noter(cas, rep())).toMatchObject({ reussi: true, score: 1 });
    expect(noter(cas, rep({ factures: ["f2026-0002 ", "F2026-0001", "F2026-0003"] })).reussi).toBe(true);
  });

  it("gives partial credit for a partial invoice set", () => {
    const n = noter(cas, rep({ factures: ["F2026-0001", "F2026-0002"] }));
    expect(n.reussi).toBe(false);
    expect(n.f1_factures).toBeCloseTo(0.8, 3);
    expect(n.score).toBeCloseTo(0.5 * 0.8 + 0.5, 3);
  });

  it("fails a wrong gap type or amount, and a spurious credit note", () => {
    expect(noter(cas, rep({ type_ecart: "paiement_partiel" })).reussi).toBe(false);
    expect(noter(cas, rep({ montant_ecart: 0.02 })).reussi).toBe(false);
    expect(noter(cas, rep({ montant_ecart: 0.01 })).reussi).toBe(true);
    expect(noter(cas, rep({ avoirs: ["AV2026-001"] })).reussi).toBe(false);
  });

  it("scores 0 when there is no (valid) final answer", () => {
    expect(noter(cas, undefined)).toMatchObject({ reussi: false, score: 0, erreur: "pas de réponse finale" });
    expect(noter(cas, { factures: "F2026-0001" })).toMatchObject({ reussi: false, score: 0, erreur: "réponse finale mal formée" });
  });
});
