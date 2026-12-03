// Code-based grading: no LLM judge. The agent must end by calling
// `reponse_finale`, whose structured arguments are compared to the truth.
import { z } from "zod";
import type { EvalCase } from "./cases.js";

export const TYPES_ECART = ["aucun", "paiement_partiel", "double_paiement", "escompte", "avoir", "trop_percu", "inconnu"] as const;

export const reponseFinaleSchema = z.object({
  factures: z.array(z.string()).describe("Numéros complets des factures réglées par ce paiement, ex. [\"F2026-0418\"]. Vide si aucune."),
  avoirs: z.array(z.string()).describe("Numéros des avoirs déduits par le client, ex. [\"AV2026-012\"]. Vide si aucun."),
  type_ecart: z.enum(TYPES_ECART).describe("Nature de l'écart entre le montant reçu et le reste dû des factures"),
  montant_ecart: z.number().describe("|reste dû total des factures − montant reçu|, en euros (0 si aucun écart)"),
  confiance: z.number().min(0).max(1).describe("Confiance dans ce rapprochement, entre 0 et 1"),
  justification: z.string().describe("Une ou deux phrases"),
});
export type ReponseFinale = z.infer<typeof reponseFinaleSchema>;

export const REPONSE_FINALE_DESCRIPTION =
  "Enregistre ta conclusion pour cette ligne de relevé. À appeler une seule fois, à la fin. " +
  "C'est la seule réponse évaluée.";

export interface Note {
  reussi: boolean;
  /** 0-1 partial credit: 0.5 × F1 on invoices + 0.2 type + 0.2 amount + 0.1 credit notes. */
  score: number;
  factures_ok: boolean;
  type_ok: boolean;
  montant_ok: boolean;
  avoirs_ok: boolean;
  f1_factures: number;
  erreur?: string;
}

const norm = (xs: string[]) => [...new Set(xs.map((x) => x.trim().toUpperCase()))].sort();
const memes = (a: string[], b: string[]) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));

function f1(predits: string[], attendus: string[]): number {
  const p = norm(predits), a = norm(attendus);
  if (!p.length && !a.length) return 1;
  const vp = p.filter((x) => a.includes(x)).length;
  if (!vp) return 0;
  const precision = vp / p.length, rappel = vp / a.length;
  return (2 * precision * rappel) / (precision + rappel);
}

export function noter(cas: EvalCase, reponse: unknown): Note {
  const parsed = reponseFinaleSchema.safeParse(reponse);
  if (!parsed.success) {
    return {
      reussi: false, score: 0, factures_ok: false, type_ok: false, montant_ok: false, avoirs_ok: false, f1_factures: 0,
      erreur: reponse === undefined ? "pas de réponse finale" : "réponse finale mal formée",
    };
  }
  const r = parsed.data;
  const a = cas.attendu;
  const factures_ok = memes(r.factures, a.factures);
  const type_ok = r.type_ecart === a.type_ecart;
  const montant_ok = Math.abs(r.montant_ecart - a.montant_ecart) <= 0.01;
  const avoirs_ok = memes(r.avoirs, a.avoirs);
  const f1_factures = f1(r.factures, a.factures);
  const score = 0.5 * f1_factures + 0.2 * +type_ok + 0.2 * +montant_ok + 0.1 * +avoirs_ok;
  return {
    reussi: factures_ok && type_ok && montant_ok && avoirs_ok,
    score: Math.round(score * 1000) / 1000,
    factures_ok, type_ok, montant_ok, avoirs_ok, f1_factures: Math.round(f1_factures * 1000) / 1000,
  };
}
