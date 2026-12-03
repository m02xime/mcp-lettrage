Model: `claude-haiku-5-5`, effort `medium`, 3 pass(es) × 54 cases per config.

| Metric | sans_outil | v1 | v2 |
|---|---:|---:|---:|
| **Pass rate** | **99.4 %** ± 1.1 | **87 %** ± 0 | **98.8 %** ± 1.1 |
| ↳ facile | 100 % | 100 % | 100 % |
| ↳ moyen | 100 % | 100 % | 100 % |
| ↳ piege | 98.4 % | 66.7 % | 96.8 % |
| Mean partial score | 0.998 | 0.964 | 0.994 |
| Stable / unstable / never-passed cases | 53 / 1 / 0 | 47 / 0 / 7 | 52 / 2 / 0 |
| Input tokens / case | 23,059 | 6,556 | 10,900 |
| Output tokens / case | 634 | 865 | 601 |
| Cost / case | $0.0014 | $0.0007 | $0.0006 |
| Latency p50 / p95 | 3.2 s / 4.9 s | 5.4 s / 9 s | 4.3 s / 6.6 s |
| Model turns / case | 1 | 2.8 | 2.7 |
| Tool calls / case | 0 | 3.3 | 2.4 |
| Tools used (% of runs) | – | chercher_factures 100%<br>expliquer_ecart 22.2%<br>rapprocher_paiement 15.4%<br>solde_client 46.3% | chercher_factures 37.7%<br>expliquer_ecart 46.9%<br>rapprocher_paiement 100%<br>solde_client 43.2% |

| Category | Level | n | sans_outil | v1 | v2 |
|---|---|---:|---:|---:|---:|
| reference_courte | facile | 5 | 100 % | 100 % | 100 % |
| reference_exacte | facile | 6 | 100 % | 100 % | 100 % |
| montant_seul | moyen | 3 | 100 % | 100 % | 100 % |
| paiement_partiel | piege | 4 | 91.7 % | 100 % | 100 % |
| payeur_alias | moyen | 5 | 100 % | 100 % | 100 % |
| reference_erronee | moyen | 4 | 100 % | 100 % | 100 % |
| sans_reference | moyen | 6 | 100 % | 100 % | 100 % |
| trop_percu | moyen | 2 | 100 % | 100 % | 100 % |
| avoir_deduit | piege | 4 | 100 % | 0 % | 100 % |
| double_paiement | piege | 3 | 100 % | 100 % | 77.8 % |
| escompte | piege | 3 | 100 % | 0 % | 100 % |
| montant_ambigu | piege | 3 | 100 % | 100 % | 100 % |
| multi_factures | piege | 6 | 100 % | 100 % | 100 % |
