// Context for the "no tools" baseline: without tools the model cannot see the
// ledger, so the whole ledger is pasted into the system prompt (as an accountant
// would export it): customers + aliases, every invoice with its balance,
// unapplied credit notes. This is the fair "just stuff the context" alternative.
import { pool } from "../src/db/pool.js";

const csv = (rows: Record<string, unknown>[]) => {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]!);
  const cell = (v: unknown) => (v === null || v === undefined ? "" : Array.isArray(v) ? v.join(" | ") : String(v));
  return [cols.join(";"), ...rows.map((r) => cols.map((c) => cell(r[c])).join(";"))].join("\n");
};

export async function exporterGrandLivre(): Promise<string> {
  const [clients, factures, avoirs] = await Promise.all([
    pool.query(`SELECT code, raison_sociale, alias FROM clients ORDER BY code`),
    pool.query(`SELECT f.numero, c.code AS client, f.date_emission AS emission, f.date_echeance AS echeance,
                       f.montant_ttc AS ttc, f.reste_du, f.escompte_taux AS escompte_pct
                  FROM v_factures_solde f JOIN clients c ON c.id = f.client_id ORDER BY f.numero`),
    pool.query(`SELECT a.numero, c.code AS client, f.numero AS facture, a.montant, a.motif
                  FROM avoirs a JOIN clients c ON c.id = a.client_id LEFT JOIN factures f ON f.id = a.facture_id
                 WHERE NOT EXISTS (SELECT 1 FROM lettrages l WHERE l.avoir_id = a.id) ORDER BY a.numero`),
  ]);
  return [
    "## Clients (alias = noms vus sur les relevés)",
    csv(clients.rows),
    "",
    "## Factures (reste_du = 0 : soldée)",
    csv(factures.rows),
    "",
    "## Avoirs non imputés",
    csv(avoirs.rows),
  ].join("\n");
}
