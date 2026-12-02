// Tool-level accuracy (no LLM): is the top candidate of rapprocher_paiement right?
//   npm run tools:accuracy
import { pool } from "../src/db/pool.js";
import { rapprocherPaiementV1 } from "../src/tools/v1.js";
import { rapprocherPaiementV2 } from "../src/tools/v2.js";

const { rows: cas } = await pool.query(
  `SELECT v.*, r.libelle FROM verite.rapprochements v JOIN releves_bancaires r ON r.id = v.releve_id ORDER BY v.categorie, v.releve_id`,
);
const verbose = process.argv.includes("-v");
const stats: Record<string, { n: number; v1: number; v2: number }> = {};
for (const c of cas) {
  const r1 = (await rapprocherPaiementV1.handler({ releve_id: c.releve_id })) as { candidats: { facture: string }[] };
  const r2 = (await rapprocherPaiementV2.handler({ releve_id: c.releve_id })) as {
    candidats: { factures: string[]; type_ecart: string; montant_ecart: number; score: number }[];
  };
  const attendu = [...c.factures].sort().join("+");
  const ok1 = r1.candidats[0]?.facture === attendu && c.type_ecart === "aucun";
  const t2 = r2.candidats[0];
  const ok2 = !!t2 && t2.factures.join("+") === attendu && t2.type_ecart === c.type_ecart && Math.abs(t2.montant_ecart - c.montant_ecart) < 0.01;
  const s = (stats[c.categorie] ??= { n: 0, v1: 0, v2: 0 });
  s.n++; s.v1 += +ok1; s.v2 += +ok2;
  if (verbose && !ok2) {
    console.log(`✗ ${c.categorie} #${c.releve_id} ${c.libelle}\n   attendu ${attendu} ${c.type_ecart} ${c.montant_ecart}`);
    for (const x of r2.candidats.slice(0, 3)) console.log(`   got ${x.factures.join("+")} ${x.type_ecart} ${x.montant_ecart} (${x.score})`);
  }
}
console.table(stats);
const tot = Object.values(stats).reduce((a, s) => ({ n: a.n + s.n, v1: a.v1 + s.v1, v2: a.v2 + s.v2 }), { n: 0, v1: 0, v2: 0 });
console.log(`top-1 exact: v1 ${tot.v1}/${tot.n}, v2 ${tot.v2}/${tot.n}`);
await pool.end();
