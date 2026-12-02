import type { z } from "zod";

/**
 * A tool definition shared by the MCP server and the eval runner.
 * The same object is exposed over MCP (stdio) and passed to the Anthropic API
 * in the evals, so both measure exactly the same tool.
 */
export interface ToolDef<S extends z.ZodObject = z.ZodObject> {
  name: string;
  description: string;
  schema: S;
  handler: (args: z.infer<S>) => Promise<unknown>;
}

export const defineTool = <S extends z.ZodObject>(t: ToolDef<S>): ToolDef => t as unknown as ToolDef;

export const cents = (x: number) => Math.round(x * 100);
export const eur = (c: number) => Math.round(c) / 100;

export function normaliser(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9& ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface LibelleAnalyse {
  /** Payer name left once bank prefixes, references and keywords are removed. */
  payeur: string;
  /** Invoice sequence numbers found (418 for F2026-0418, FACT 418, FA20260418...). */
  references: number[];
  /** Bank channel. */
  canal: "virement" | "cheque" | "autre";
  mots_cles: string[];
}

const PREFIXES = [
  /^VIR SEPA RECU \/FRM /, /^VIR SEPA RECU /, /^VIR SEPA /, /^VIR INST /, /^VIREMENT DE /, /^VIR RECU /, /^VIR /,
];
const MOTS_CLES = ["ACOMPTE", "SOLDE", "REGLEMENT", "PAIEMENT", "FACTURE", "MOINS AVOIR", "AVOIR", "MERCI", "RELEVE", "ECH", "REMB"];

/** Parses a raw bank label. Tolerant to the common French bank formats. */
export function analyserLibelle(libelle: string): LibelleAnalyse {
  let s = " " + libelle.toUpperCase().replace(/\s+/g, " ").trim() + " ";
  const refs = new Set<number>();
  const take = (re: RegExp) => {
    s = s.replace(re, (_m, n: string) => {
      refs.add(Number(n));
      return " ";
    });
  };
  // Order matters: most specific formats first.
  take(/\/?REF\/?\s*F2026-(\d{1,4})\b/g);
  take(/\/INV\/2026-(\d{1,4})\b/g);
  take(/\bFACTURE\s+F2026-(\d{1,4})\b/g);
  take(/\bF2026-(\d{1,4})\b/g);
  take(/\bFA2026(\d{4})\b/g);
  take(/\bN\s*FACT\s+(\d{1,4})\b/g);
  take(/\bFACT\s+(\d{1,4})\b/g);
  take(/\bREF\s+F(\d{1,4})\b/g);
  take(/\bF(\d{1,4})\b/g);

  let canal: LibelleAnalyse["canal"] = "autre";
  if (/^ (REMISE CHQ|REM CHQ)/.test(s)) {
    canal = "cheque";
    s = s.replace(/^ (REMISE CHQ|REM CHQ)( N)? ?\d*/, " ");
  }
  s = s.trim();
  for (const p of PREFIXES) {
    if (p.test(s)) {
      canal = "virement";
      s = s.replace(p, "");
      break;
    }
  }
  const mots: string[] = [];
  for (const k of MOTS_CLES) {
    const re = new RegExp(`\\b${k}\\b( (OCT|NOV|SEPT|SEPTEMBRE|OCTOBRE))?`, "g");
    if (re.test(s)) {
      mots.push(k);
      s = s.replace(re, " ");
    }
  }
  s = s.replace(/\bREF\b|\//g, " ");
  return { payeur: normaliser(s), references: [...refs], canal, mots_cles: mots };
}

/** True if two 4-digit references differ by one adjacent swap or one digit. */
export function referenceProche(a: number, b: number): boolean {
  if (a === b) return false;
  const x = String(a).padStart(4, "0");
  const y = String(b).padStart(4, "0");
  let diff: number[] = [];
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) diff.push(i);
  if (diff.length === 1) return true;
  return diff.length === 2 && diff[1] === diff[0]! + 1 && x[diff[0]!] === y[diff[1]!] && x[diff[1]!] === y[diff[0]!];
}

export const sequenceDe = (numero: string) => Number(numero.slice(-4));

/** All subsets of size 2..maxTaille whose sum equals `cible` (cents). Inputs are small (< 25 items). */
export function combinaisons<T>(items: T[], valeur: (t: T) => number, cible: number, maxTaille = 4, maxResultats = 5): T[][] {
  const out: T[][] = [];
  const tri = [...items].sort((a, b) => valeur(a) - valeur(b));
  const rec = (start: number, choix: T[], somme: number) => {
    if (out.length >= maxResultats) return;
    if (choix.length >= 2 && somme === cible) out.push([...choix]);
    if (choix.length === maxTaille) return;
    for (let i = start; i < tri.length; i++) {
      const v = valeur(tri[i]!);
      if (somme + v > cible) break;
      choix.push(tri[i]!);
      rec(i + 1, choix, somme + v);
      choix.pop();
    }
  };
  rec(0, [], 0);
  return out;
}
