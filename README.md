# mcp-lettrage

[![CI](https://github.com/m02xime/mcp-lettrage/actions/workflows/ci.yml/badge.svg)](https://github.com/m02xime/mcp-lettrage/actions/workflows/ci.yml) [![mcp-lettrage MCP server](https://glama.ai/mcp/servers/m02xime/mcp-lettrage/badges/score.svg)](https://glama.ai/mcp/servers/m02xime/mcp-lettrage)

**An MCP server for bank reconciliation, and an eval suite that measures whether its tools actually help an agent.**

![Claude reconciling five bank lines through the hosted MCP server: it lists the unmatched lines, calls rapprocher_paiement on each, and returns a table with invoices, gaps and confidence](docs/demo.gif)

*Claude (claude.ai, custom connector pointing at the hosted server) lists the unmatched bank lines, calls `rapprocher_paiement` on each and returns the matches: three exact payments, one 50 % instalment, and a bank-interest line it correctly refuses to match to any invoice.*

*Lettrage* is the French accounting term for matching each incoming bank payment to the customer invoices it settles. It sounds trivial until you read a real bank statement:

```
VIR SEPA RECU /FRM SARL IMPRIMERIE MARECH F429 F522 F489      18 158,79 €
VIR RECU COUVERTURE MICHE                                        151,01 €
VIR INST GF SERVICES N FACT 0510                                 331,65 €
VIREMENT DE LACROIX OPTIQUE REF F2026-0431                    12 256,37 €
```

The labels are truncated by the bank, references come in half a dozen formats or with typos, the payer is sometimes a holding company instead of the customer, one transfer can settle three invoices, and the amount rarely matches the invoice: partial payments, early-payment discounts, credit notes deducted, double payments. (The four lines above: three invoices in one transfer, an unapplied credit note deducted, a parent company paying, a reference with two digits swapped that points to *another* customer's invoice.)

This repository is a public, fully synthetic re-implementation of a problem I solved in production for an ERP (in PHP/Laravel, not shown here). It contains:

1. **A synthetic ledger in Postgres**, generated from a fixed seed: 80 customers, 573 invoices, 45 credit notes, 461 bank lines, and 54 ground-truth bank lines covering 13 reconciliation scenarios. No real data.
2. **An MCP server in TypeScript** (official SDK, stdio) exposing the reconciliation tools in two versions: **v1**, the naive version you would ship first, and **v2**, the version the evals pushed towards.
3. **An eval suite** that runs Claude on the 54 cases in three configurations (**no tools**, **tools v1**, **tools v2**) and grades the answers **in code**, measuring pass rate, tool usage, tokens, cost, latency and variance across runs.

## Architecture

```mermaid
flowchart LR
  subgraph data["Synthetic data (fixed seed)"]
    gen["src/seed/generate.ts"] --> pg[("Postgres 18<br>pg_trgm + unaccent")]
    gen --> truth["schema verite<br>(ground truth)"]
    gen --> cases["evals/cases.jsonl<br>54 cases"]
  end

  subgraph tools["Tools (shared definitions)"]
    v1["v1: exact match"]
    v2["v2: fuzzy payer, typo refs,<br>subset sum, discount,<br>credit notes, double payment"]
  end
  pg --> v1 & v2

  v1 & v2 --> mcp["MCP server (stdio)<br>src/server.ts --tools v1|v2"]
  mcp --> desktop["Claude Desktop"]

  v1 & v2 --> runner["Eval runner<br>evals/run.ts"]
  cases --> runner
  pg -- "ledger export<br>(no-tools baseline)" --> runner
  runner <--> api["Claude API<br>claude-opus-5-5"]
  runner --> grade["Code grader<br>evals/grade.ts"] --> results["evals/results/*<br>summary.md / runs.jsonl"]
```

The same `ToolDef` objects (name, description, zod schema, handler) are registered on the MCP server **and** handed to the Claude API by the eval runner, so the evals measure exactly what Claude Desktop sees. The tools never read the ground-truth schema (a test enforces it).

### Tools

| Tool | v1 | v2 |
|---|---|---|
| `rapprocher_paiement` (match a payment) | full `F2026-XXXX` reference or exact amount, one invoice | parses 6 reference formats, fuzzy payer to customer (aliases included), typo-tolerant references, 2-4 invoice combinations (subset sum), discount / credit note / double payment / partial / overpayment; scored and explained candidates |
| `chercher_factures` (search invoices) | `ILIKE` on name, exact number or amount | partial numbers, fuzzy names, amount with tolerance, status and date filters |
| `solde_client` (customer balance) | total due | open invoices with days overdue, unapplied credit notes, last payments; resolves bank aliases |
| `expliquer_ecart` (explain the gap) | partial or overpayment only | 7 gap types with amount, explanation and suggested accounting entry |
| `lister_releves_a_lettrer` (list unmatched lines) | – | entry point for an interactive session (not used by the evals) |

All tools are read-only: the agent proposes, a human posts.

## Results

### 1. Tools alone, no LLM (free, deterministic)

Is the **top candidate** of `rapprocher_paiement` exactly right (invoices, gap type and gap amount)? `npm run tools:accuracy`

| Category | n | v1 | v2 |
|---|---:|---:|---:|
| reference_exacte | 6 | 6 | 6 |
| reference_courte | 5 | 5 | 5 |
| sans_reference (no reference) | 6 | 6 | 6 |
| payeur_alias (holding / acronym pays) | 5 | 5 | 5 |
| montant_seul (cheque, amount only) | 3 | 3 | 3 |
| reference_erronee (typo in reference) | 4 | 0 | 4 |
| trop_percu (overpayment) | 2 | 0 | 2 |
| paiement_partiel (instalment) | 4 | 0 | 4 |
| multi_factures (one transfer, 2-3 invoices) | 6 | 0 | 6 |
| double_paiement | 3 | 0 | 3 |
| escompte (2 % discount) | 3 | 0 | 3 |
| avoir_deduit (credit note deducted) | 4 | 0 | 4 |
| montant_ambigu (two customers owe the same amount) | 3 | 1 | 3 |
| **Total** | **54** | **26** | **54** |

On five other seeds the tools never saw (`npm run db:seed -- 1` … `5`), v1 scores 25-29 / 54 and v2 54 / 54. One held-out failure ("SARL TRANSPORTS", a name too generic to identify the customer, plus a typo in the reference) led to a general fix rather than a special case. **Caveat:** the generator and v2 have the same author, so 54/54 mainly shows that v2 covers the scenarios the generator produces. The agent evals below are the real test.

### 2. Agent evals: Claude with no tools vs tools v1 vs tools v2

`claude-opus-5-5`, effort `medium`, **54 cases × 3 configs × 3 passes = 486 conversations**, 10 minutes, **$13.76** in total. Raw data (every run, answer, tool sequence, tokens): [`evals/results/2026-12-03T09-21-13/`](evals/results/2026-12-03T09-21-13/).

| Metric | no tools (whole ledger in prompt) | tools v1 | tools v2 |
|---|---:|---:|---:|
| **Pass rate** (± std dev across 3 passes) | **100 %** ± 0 | **92.6 %** ± 0 | **100 %** ± 0 |
| ↳ easy (11 cases) | 100 % | 100 % | 100 % |
| ↳ medium (22) | 100 % | 100 % | 100 % |
| ↳ traps (21) | 100 % | 81 % | 100 % |
| Cases passed in every pass / never | 54 / 0 | 50 / 4 | 54 / 0 |
| Input tokens / case (incl. cache) | 23,059 | 6,123 | 10,693 |
| Output tokens / case | 375 | 533 | 424 |
| **Cost / case** | **$0.049** | $0.017 | **$0.019** |
| Latency p50 / p95 | 4.1 s / 7.2 s | 5.1 s / 11.6 s | 4.3 s / 8.0 s |
| Model turns / case | 1 | 2.7 | 2.7 |
| Tool calls / case | 0 | 3.2 | 1.9 |
| Tools used (% of runs) | – | `rapprocher_paiement` 100 %, `chercher_factures` 100 %, `expliquer_ecart` 29 %, `solde_client` 26 % | `rapprocher_paiement` 100 %, `solde_client` 51 %, `expliquer_ecart` 21 %, `chercher_factures` 13 % |

Per category, every configuration passes every case **except v1 on `avoir_deduit` (credit note deducted): 0 / 12 runs**. Full per-category table: [`summary.md`](evals/results/2026-12-03T09-21-13/summary.md).

What the numbers say:

- **Accuracy saturates on a strong model, so the tools earn their keep elsewhere.** Opus 5.5 reconciles all 54 cases with no tools at all when the whole ledger (≈ 570 invoices, ~23k tokens) is pasted into its prompt. Tools v2 match that accuracy at **2.6× lower cost per case** and less than half the input tokens, and unlike the pasted ledger they do not grow with the size of the books. On a real ledger of tens of thousands of invoices, the no-tools baseline is not an option at all.
- **A missing capability fails silently.** v1 has no access to credit notes. On the 4 credit-note cases, in all 3 passes, the agent found the right invoice and the right gap amount, then reported a *partial payment*: a confident, plausible, wrong answer that in real life means chasing a customer for money they do not owe. Nothing in the transcript looks like a failure; only the eval catches it. v2's `expliquer_ecart` and `solde_client` surface unapplied credit notes, and the category goes from 0 % to 100 %.
- **Better tools mean fewer calls, not just better answers.** v1 compensates for exact-match-only tools by calling `chercher_factures` on every case (3.2 tool calls per case, p95 latency 11.6 s). v2 resolves most lines with one `rapprocher_paiement` call and uses the others to confirm (1.9 calls, p95 8.0 s), for about the same cost as v1.
- **Stable across reruns.** The pass rate does not move between the 3 passes (std dev 0) and no case flips between pass and fail. The v1 credit-note failure is systematic, not noise.
- **Limits.** One effort level (`medium`); 54 cases from one generator (whose scenarios v2 was built to cover, see section 1). A smaller model is where differences should grow: see the Haiku run below.

```bash
npm run evals                          # this run: 54 cases x 3 configs x 3 passes (~$14)
npm run evals -- --limit 5 --runs 1    # quick trial (~$1)
npm run evals -- --model claude-haiku-5-5   # section 3 (~$0.45)
```

### 3. Same evals on a small model: Claude Haiku 5.5

`claude-haiku-5-5`, effort `medium`, same 486 conversations, 9 minutes, **$0.44** in total. Raw data: [`evals/results/2026-12-03T09-44-55/`](evals/results/2026-12-03T09-44-55/).

| Metric | no tools (whole ledger in prompt) | tools v1 | tools v2 |
|---|---:|---:|---:|
| **Pass rate** (± std dev across 3 passes) | **99.4 %** ± 1.1 | **87.0 %** ± 0 | **98.8 %** ± 1.1 |
| ↳ traps (21) | 98.4 % | 66.7 % | 96.8 % |
| Cases passed in every pass / never | 53 / 0 | 47 / 7 | 52 / 0 |
| Input tokens / case | 23,059 | 6,556 | 10,900 |
| **Cost / case** | $0.0014 | $0.0007 | **$0.0006** |
| Latency p50 / p95 | 3.2 s / 4.9 s | 5.4 s / 9.0 s | 4.3 s / 6.6 s |
| Tool calls / case | 0 | 3.3 | 2.4 |

Failures by category: v1 fails **every credit-note case (12/12) and now every discount case (9/9)**; v2 misses 2 of 9 double-payment runs; no-tools misses 1 of 12 instalment runs.

- **The smaller model widens the v1 gap.** On Opus, v1 only missed credit notes; on Haiku it also misreads the 2 % early-payment discount (9/9 failures), because nothing in v1's output points at the invoice's discount terms. v2 states them in the candidate (`écart escompte`) and Haiku gets all of them.
- **Tools v2 on Haiku: 98.8 % for $0.0006 per bank line**, 30× cheaper than v2 on Opus ($0.019) for 1.2 points less, and 2.3× cheaper than pasting the ledger into Haiku's prompt. For a high-volume reconciliation job, this is the configuration to ship.
- **The 2 v2 misses are a convention, not a matching error.** On a double payment, Haiku found the already-settled invoice and the right gap amount but listed no invoice (`factures: []`), whereas the grader expects the invoice that was paid twice. The prompt does not say which one is right; making it explicit is the next fix to try.
- **Variance appears on the small model.** Opus never flipped between passes; on Haiku 3 cases do (1 no-tools, 2 v2), which is why the suite runs several passes.

> The eval harness of this project is now a standalone tool that evaluates **any** MCP server: [**mcp-evals**](https://github.com/m02xime/mcp-evals). Its [`examples/mcp-lettrage`](https://github.com/m02xime/mcp-evals/tree/main/examples/mcp-lettrage) reruns these 54 cases against the hosted server and reproduces the numbers above (Haiku: v1 86.4 %, v2 99.4 %).

## How it is graded

Each case is one bank line. The agent sees only the line (id, date, label, amount) and must end by calling `reponse_finale` with `{factures, avoirs, type_ecart, montant_ecart, confiance, justification}`. Grading is pure code ([`evals/grade.ts`](evals/grade.ts)), with no LLM judge:

- **pass** = same invoice set **and** same gap type **and** gap amount within €0.01 **and** same credit notes
- **partial score** = 0.5 × F1 on invoices + 0.2 type + 0.2 amount + 0.1 credit notes
- the runner records, per run: tools called in order, model turns, input / output / cache tokens, cost, wall-clock and API latency, stop reasons, errors (refusals count as failures; no fallback model, so every result is from the model under test)
- the summary reports pass rate per level and per category, the standard deviation of the pass rate across passes, and cases that pass in every pass vs only some

Case format, categories and gap conventions: [`evals/README.md`](evals/README.md).

## Run it

Requirements: Node 20+, PostgreSQL with the `pg_trgm`, `unaccent` and `fuzzystrmatch` extensions (bundled with the standard Postgres installers).

```bash
npm install
psql -U postgres -h localhost -f db/bootstrap.sql   # creates role + database + extensions (prompts for a password)
cp .env.example .env                                # set DATABASE_URL (and ANTHROPIC_API_KEY for the evals)
npm run db:seed                                     # schema + synthetic data, deterministic
npm test                                            # 49 tests (DB tests skip without DATABASE_URL)
npm run tools:accuracy                              # tool-level results above, no API calls
npm run build && npm run smoke -- dist              # MCP server over real stdio
```

| Script | What it does |
|---|---|
| `db:seed [-- seed]` | recreate the schema and load the dataset (default seed 20261130) |
| `evals:cases` | regenerate `evals/cases.jsonl` from the seed (a test fails if it drifts) |
| `tools:accuracy [-- -v]` | top-1 accuracy of v1 / v2 without an LLM |
| `evals [-- options]` | agent evals: `--configs sans_outil,v1,v2 --runs 3 --limit N --cases id,id --concurrency 4 --model ID --effort medium` |
| `build`, `start` | compile to `dist/`, start the MCP server (`--tools v1\|v2`, default v2) |
| `smoke [-- dist]` | spawn the server over stdio, list tools, match one line |
| `dev:http`, `start:http` | remote MCP server over Streamable HTTP (`/mcp`, `/v1/mcp`, `/health`) |
| `desktop-config [-- --both]` | print the Claude Desktop config block for this checkout |
| `demo [-- v1]` | replay the Claude Desktop demo against the real MCP server over stdio, no LLM call |

## Demo in Claude Desktop

```bash
npm run build
npm run desktop-config -- --both   # v1 and v2 side by side
```

Paste the printed block into `claude_desktop_config.json` (Windows: `%APPDATA%\Claude\claude_desktop_config.json`, macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`) and restart Claude Desktop. Then try:

1. *"Quels paiements reçus ne sont pas encore lettrés ?"* ("Which incoming payments are still unmatched?") → `lister_releves_a_lettrer`
2. *"Lettre la ligne `VIR SEPA MARTIN & FILS F549 F505 F469`."* ("Match this line.") → 3 invoices found by subset sum, score 0.99
3. *"Et `VIR RECU COUVERTURE MICHE` ?"* ("And this one?") → invoice minus an unapplied credit note, score 0.58, confirmed with `expliquer_ecart`
4. *"`VIR INST GF SERVICES N FACT 0510` : qui est GF SERVICES ?"* ("Who is GF SERVICES?") → `solde_client` resolves the bank alias

Full script: [`docs/claude-desktop.md`](docs/claude-desktop.md). To see what each tool returns for these lines without Claude Desktop or an API key: `npm run demo` (and `npm run demo -- v1` for comparison: v1 finds nothing for the first two).

## Connect your Claude to a hosted server

Listed in the [official MCP registry](https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.m02xime/mcp-lettrage) as `io.github.m02xime/mcp-lettrage`. Also on [Glama](https://glama.ai/mcp/servers/m02xime/mcp-lettrage), where you can browse the tools, check the server's quality score and try it in the [MCP Inspector](https://glama.ai/mcp/inspector).

**Live instance:** `https://mcp-lettrage.vercel.app/mcp` (tools v2) · `…/v1/mcp` (tools v1). In claude.ai: **Settings → Connectors → Add custom connector**, paste the URL, enable it in a conversation and ask *"Lettre la ligne VIR SEPA MARTIN & FILS F549 F505 F469"*.

`src/http.ts` serves the same tools over **Streamable HTTP** (stateless, read-only, rate-limited): `POST /mcp` (v2) and `POST /v1/mcp` (v1). Once deployed, anyone can test it with nothing installed: in claude.ai, **Settings → Connectors → Add custom connector**, paste `https://<host>/mcp`, and ask *"Lettre la ligne VIR SEPA MARTIN & FILS F549 F505 F469"*. Deployment (hosted Postgres with a read-only role, Dockerfile, env vars) and a tunnel option for a one-off session: [`docs/remote.md`](docs/remote.md).

## Repository layout

```
db/            schema.sql (tables, balance view, trigram indexes, ground-truth schema), bootstrap.sql
src/seed/      deterministic generator (PRNG, name lists, 13 scenarios) and loader
src/tools/     shared ToolDef, label parser, v1, v2
src/server.ts  MCP server (stdio)
src/http.ts    remote MCP server (Streamable HTTP, stateless)
evals/         cases.jsonl, grader, agent loop, no-tools ledger export, stats, runner, results/
scripts/       seed, migrate, build-cases, tool-accuracy, smoke-stdio, desktop-config
tests/         49 tests: generator invariants, parser, tools on the DB, MCP protocol (stdio and HTTP), agent loop with a fake client
```

## Design notes

- **Why a no-tools baseline with the whole ledger in the prompt?** Without tools the model cannot see the data at all, so comparing against an empty prompt would be meaningless. Pasting the ledger is the honest alternative to tools, and it shows the real trade-off: accuracy may hold on a small ledger, cost and context do not.
- **Why code grading?** Every case has a single correct answer (a set of invoice numbers, a gap type, an amount), so an LLM judge would only add noise and cost.
- **Why cases from a generator instead of hand-written ones?** Every case is reproducible from the seed, and the trap cases are checked by tests to be solvable *and* actually hard (the amount-only cheque points to exactly one open invoice; the ambiguous amount is owed by exactly two customers; no single invoice matches a multi-invoice transfer).
- **Read-only tools.** Posting a match is an accounting entry; in production this goes through a human validation step.

## License

MIT. All company names, amounts and labels are generated; any resemblance to a real company is coincidental.
