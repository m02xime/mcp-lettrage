// Eval cases are derived from the seed's ground truth (no DB needed) and
// committed as evals/cases.jsonl so they can be read and reviewed.
import { DEFAULT_SEED, generateDataset, type Niveau, type TypeEcart } from "../src/seed/generate.js";

export interface EvalCase {
  id: string;
  niveau: Niveau;
  categorie: string;
  /** What makes the case hard, for humans reading the results. */
  piege: string;
  releve: { id: number; date: string; libelle: string; montant: number };
  attendu: { factures: string[]; avoirs: string[]; type_ecart: TypeEcart; montant_ecart: number };
}

export const PIEGES: Record<string, string> = {
  reference_exacte: "Référence complète et montant exact.",
  reference_courte: "Référence abrégée (F418, FA20260418, /INV/2026-0418…) et nom tronqué.",
  reference_erronee: "Référence avec faute de frappe, qui peut désigner la facture d'un autre client.",
  sans_reference: "Aucune référence : retrouver le client par son nom, puis la facture par le montant.",
  payeur_alias: "Le payeur est une holding, un groupe ou un sigle, pas la raison sociale.",
  montant_seul: "Remise de chèque : ni nom ni référence, le montant est le seul indice.",
  multi_factures: "Un virement règle 2 ou 3 factures ; aucune facture seule n'a ce montant.",
  paiement_partiel: "Acompte : montant inférieur à la facture ; sans référence, une seule facture ouverte possible.",
  double_paiement: "La facture référencée est déjà soldée : c'est un paiement en double.",
  escompte: "Le client a déduit l'escompte de 2 % prévu sur la facture.",
  avoir_deduit: "Le client a déduit un avoir non encore imputé.",
  montant_ambigu: "Deux clients doivent exactement ce montant ; seul le nom permet de trancher.",
  trop_percu: "Le client a payé un peu plus que la facture.",
};

const ORDRE_NIVEAU: Record<Niveau, number> = { facile: 0, moyen: 1, piege: 2 };

export function construireCas(seed = DEFAULT_SEED): EvalCase[] {
  const ds = generateDataset(seed);
  const releves = new Map(ds.releves.map((r) => [r.id, r]));
  const compteur = new Map<string, number>();
  return [...ds.verite]
    .sort((a, b) => ORDRE_NIVEAU[a.niveau] - ORDRE_NIVEAU[b.niveau] || a.categorie.localeCompare(b.categorie) || a.releve_id - b.releve_id)
    .map((v) => {
      const n = (compteur.get(v.categorie) ?? 0) + 1;
      compteur.set(v.categorie, n);
      const r = releves.get(v.releve_id)!;
      return {
        id: `${v.categorie}-${n}`,
        niveau: v.niveau,
        categorie: v.categorie,
        piege: PIEGES[v.categorie] ?? "",
        releve: { id: r.id, date: r.date_operation, libelle: r.libelle, montant: r.montant },
        attendu: { factures: v.factures, avoirs: v.avoirs, type_ecart: v.type_ecart, montant_ecart: v.montant_ecart },
      };
    });
}

export const serialiser = (cas: EvalCase[]) => cas.map((c) => JSON.stringify(c)).join("\n") + "\n";
