Model: `claude-opus-5-5`, effort `medium`, 1 pass(es) × 5 cases per config.

| Metric | sans_outil | v1 | v2 |
|---|---:|---:|---:|
| **Pass rate** | **100 %** ± 0 | **100 %** ± 0 | **100 %** ± 0 |
| ↳ facile | 100 % | 100 % | 100 % |
| ↳ moyen | 100 % | 100 % | 100 % |
| ↳ piege | 100 % | 100 % | 100 % |
| Mean partial score | 1 | 1 | 1 |
| Stable / unstable / never-passed cases | 5 / 0 / 0 | 5 / 0 / 0 | 5 / 0 / 0 |
| Input tokens / case | 23,058 | 5,614 | 9,857 |
| Output tokens / case | 388 | 456 | 397 |
| Cost / case | $0.123 | $0.0222 | $0.0309 |
| Latency p50 / p95 | 6.1 s / 6.8 s | 6.7 s / 7.4 s | 5 s / 6.9 s |
| Model turns / case | 1 | 2.6 | 2.6 |
| Tool calls / case | 0 | 3 | 1.8 |
| Tools used (% of runs) | – | chercher_factures 100%<br>expliquer_ecart 20%<br>rapprocher_paiement 100% | expliquer_ecart 20%<br>rapprocher_paiement 100%<br>solde_client 60% |

| Category | Level | n | sans_outil | v1 | v2 |
|---|---|---:|---:|---:|---:|
| reference_courte | facile | 1 | 100 % | 100 % | 100 % |
| reference_exacte | facile | 1 | 100 % | 100 % | 100 % |
| reference_erronee | moyen | 1 | 100 % | 100 % | 100 % |
| trop_percu | moyen | 1 | 100 % | 100 % | 100 % |
| montant_ambigu | piege | 1 | 100 % | 100 % | 100 % |
