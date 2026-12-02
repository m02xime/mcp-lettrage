// v1: the "first version a developer would ship". Exact matching only,
// terse descriptions, one invoice per payment, no discount / credit note logic.
// Kept deliberately naive: it is the baseline the evals compare v2 against.
import { z } from "zod";
import { pool } from "../db/pool.js";
import { cents, defineTool, eur } from "./common.js";

const ligne = async (id: number) => {
  const { rows } = await pool.query(`SELECT id, date_operation, libelle, montant FROM releves_bancaires WHERE id = $1`, [id]);
  if (!rows[0]) throw new Error(`Ligne de relevé ${id} introuvable`);
  return rows[0] as { id: number; date_operation: string; libelle: string; montant: number };
};

export const chercherFacturesV1 = defineTool({
  name: "chercher_factures",
  description: "Cherche des factures.",
  schema: z.object({
    client: z.string().optional(),
    numero: z.string().optional(),
    montant: z.number().optional(),
  }),
  handler: async ({ client, numero, montant }) => {
    const { rows } = await pool.query(
      `SELECT f.numero, c.raison_sociale AS client, f.date_emission, f.montant_ttc, f.reste_du
         FROM v_factures_solde f JOIN clients c ON c.id = f.client_id
        WHERE ($1::text IS NULL OR c.raison_sociale ILIKE '%' || $1 || '%')
          AND ($2::text IS NULL OR f.numero = $2)
          AND ($3::numeric IS NULL OR f.montant_ttc = $3)
        ORDER BY f.date_emission DESC LIMIT 20`,
      [client ?? null, numero ?? null, montant ?? null],
    );
    return rows;
  },
});

export const rapprocherPaiementV1 = defineTool({
  name: "rapprocher_paiement",
  description: "Rapproche une ligne de relevé bancaire avec des factures.",
  schema: z.object({ releve_id: z.number().int() }),
  handler: async ({ releve_id }) => {
    const l = await ligne(releve_id);
    const ref = l.libelle.match(/F2026-\d{4}/)?.[0];
    if (ref) {
      const { rows } = await pool.query(`SELECT numero, montant_ttc, reste_du FROM v_factures_solde WHERE numero = $1`, [ref]);
      if (rows[0]) return { candidats: [{ facture: rows[0].numero, score: cents(rows[0].montant_ttc) === cents(l.montant) ? 1 : 0.5 }] };
    }
    const { rows } = await pool.query(
      `SELECT numero FROM v_factures_solde WHERE reste_du > 0 AND montant_ttc = $1 LIMIT 5`,
      [l.montant],
    );
    return { candidats: rows.map((r) => ({ facture: r.numero, score: 0.6 })) };
  },
});

export const soldeClientV1 = defineTool({
  name: "solde_client",
  description: "Solde d'un client.",
  schema: z.object({ client: z.string() }),
  handler: async ({ client }) => {
    const { rows } = await pool.query(
      `SELECT c.raison_sociale, sum(f.reste_du) AS solde, count(*) FILTER (WHERE f.reste_du > 0)::int AS factures_ouvertes
         FROM clients c JOIN v_factures_solde f ON f.client_id = c.id
        WHERE c.raison_sociale ILIKE '%' || $1 || '%'
        GROUP BY c.raison_sociale LIMIT 5`,
      [client],
    );
    return rows;
  },
});

export const expliquerEcartV1 = defineTool({
  name: "expliquer_ecart",
  description: "Explique l'écart entre un paiement et des factures.",
  schema: z.object({ releve_id: z.number().int(), factures: z.array(z.string()) }),
  handler: async ({ releve_id, factures }) => {
    const l = await ligne(releve_id);
    const { rows } = await pool.query(`SELECT coalesce(sum(reste_du), 0) AS du FROM v_factures_solde WHERE numero = ANY($1)`, [factures]);
    const ecart = cents(rows[0].du) - cents(l.montant);
    const type = ecart === 0 ? "aucun" : ecart > 0 ? "paiement_partiel" : "trop_percu";
    return { type_ecart: type, montant_ecart: eur(Math.abs(ecart)) };
  },
});

export const outilsV1 = [chercherFacturesV1, rapprocherPaiementV1, soldeClientV1, expliquerEcartV1];
