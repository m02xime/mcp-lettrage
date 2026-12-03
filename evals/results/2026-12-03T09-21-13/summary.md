Model: `claude-opus-5-5`, effort `medium`, 3 pass(es) × 54 cases per config.

| Metric | sans_outil | v1 | v2 |
|---|---:|---:|---:|
| **Pass rate** | **100 %** ± 0 | **92.6 %** ± 0 | **100 %** ± 0 |
| ↳ facile | 100 % | 100 % | 100 % |
| ↳ moyen | 100 % | 100 % | 100 % |
| ↳ piege | 100 % | 81 % | 100 % |
| Mean partial score | 1 | 0.979 | 1 |
| Stable / unstable / never-passed cases | 54 / 0 / 0 | 50 / 0 / 4 | 54 / 0 / 0 |
| Input tokens / case | 23,059 | 6,123 | 10,693 |
| Output tokens / case | 375 | 533 | 424 |
| Cost / case | $0.049 | $0.0174 | $0.0186 |
| Latency p50 / p95 | 4.1 s / 7.2 s | 5.1 s / 11.6 s | 4.3 s / 8 s |
| Model turns / case | 1 | 2.7 | 2.7 |
| Tool calls / case | 0 | 3.2 | 1.9 |
| Tools used (% of runs) | – | chercher_factures 100%<br>expliquer_ecart 29%<br>rapprocher_paiement 100%<br>solde_client 25.9% | chercher_factures 13%<br>expliquer_ecart 21%<br>rapprocher_paiement 100%<br>solde_client 51.2% |

| Category | Level | n | sans_outil | v1 | v2 |
|---|---|---:|---:|---:|---:|
| reference_courte | facile | 5 | 100 % | 100 % | 100 % |
| reference_exacte | facile | 6 | 100 % | 100 % | 100 % |
| montant_seul | moyen | 3 | 100 % | 100 % | 100 % |
| paiement_partiel | piege | 4 | 100 % | 100 % | 100 % |
| payeur_alias | moyen | 5 | 100 % | 100 % | 100 % |
| reference_erronee | moyen | 4 | 100 % | 100 % | 100 % |
| sans_reference | moyen | 6 | 100 % | 100 % | 100 % |
| trop_percu | moyen | 2 | 100 % | 100 % | 100 % |
| avoir_deduit | piege | 4 | 100 % | 0 % | 100 % |
| double_paiement | piege | 3 | 100 % | 100 % | 100 % |
| escompte | piege | 3 | 100 % | 100 % | 100 % |
| montant_ambigu | piege | 3 | 100 % | 100 % | 100 % |
| multi_factures | piege | 6 | 100 % | 100 % | 100 % |
