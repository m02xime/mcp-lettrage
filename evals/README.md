# Eval cases

`cases.jsonl` holds 54 cases (11 easy, 22 medium, 21 traps), one bank statement line each.
It is generated from the seed's ground truth (`npm run evals:cases`) and a test fails if it drifts.

```json
{"id":"multi_factures-3","niveau":"piege","categorie":"multi_factures",
 "piege":"Un virement règle 2 ou 3 factures ; aucune facture seule n'a ce montant.",
 "releve":{"id":434,"date":"2026-11-19","libelle":"VIR SEPA MARTIN & FILS F549 F505 F469","montant":5952.52},
 "attendu":{"factures":["F2026-0469","F2026-0505","F2026-0549"],"avoirs":[],"type_ecart":"aucun","montant_ecart":0}}
```

The agent only sees `releve`. `niveau`, `categorie` and `piege` are for reporting.

| Category | n | Level | What makes it hard |
|---|---|---|---|
| reference_exacte | 6 | easy | nothing: full reference, exact amount |
| reference_courte | 5 | easy | short reference formats, truncated name |
| sans_reference | 6 | medium | find the customer by name, then the invoice by amount |
| payeur_alias | 5 | medium | payer is a holding / group / acronym |
| reference_erronee | 4 | medium | typo in the reference, which may point to another customer's invoice |
| montant_seul | 3 | medium | cheque deposit: amount is the only clue |
| trop_percu | 2 | medium | customer paid slightly too much |
| paiement_partiel | 4 | medium / trap | instalment; without a reference, only one open invoice can fit |
| multi_factures | 6 | trap | one transfer for 2-3 invoices; no single invoice has that amount |
| double_paiement | 3 | trap | referenced invoice already settled |
| escompte | 3 | trap | 2 % early-payment discount deducted |
| avoir_deduit | 4 | trap | unapplied credit note deducted |
| montant_ambigu | 3 | trap | two customers owe exactly this amount; only the name decides |

## Grading (code only, `grade.ts`)

The agent must end with a `reponse_finale` tool call:
`{factures, avoirs, type_ecart, montant_ecart, confiance, justification}`.

- **pass** = same invoice set (order and case ignored) **and** same gap type **and** gap amount within €0.01 **and** same credit-note set
- **partial score** = 0.5 × F1(invoices) + 0.2 × type + 0.2 × amount + 0.1 × credit notes
- no or malformed final answer = 0

Gap amount convention: `|remaining due of the invoices − amount received|`
(a double payment's gap is the whole amount, a credit note's gap is the credit note).
