# Demo in Claude Desktop

## Setup

```bash
npm run build
npm run desktop-config        # prints the block to paste
```

Merge the printed `mcpServers` block into `claude_desktop_config.json`
(Windows: `%APPDATA%\Claude\claude_desktop_config.json`,
macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`), then restart Claude Desktop.
The server reads `DATABASE_URL` from the project's `.env`, whatever directory Claude Desktop starts it from.

`npm run desktop-config -- --both` registers v1 and v2 side by side, to show the difference live.

## Script

Labels below come from the default seed (`npm run db:seed`).

1. **"Quels paiements reçus ne sont pas encore lettrés ?"**
   → `lister_releves_a_lettrer`
2. **"Lettre la ligne `VIR SEPA MARTIN & FILS F549 F505 F469`."**
   → `rapprocher_paiement` finds the 3 invoices whose sum is the amount (subset sum).
3. **"Et `VIR RECU COUVERTURE MICHE` ?"** (truncated name, no reference, amount ≠ any invoice)
   → candidate = invoice minus an unapplied credit note; `expliquer_ecart` confirms and suggests the entry.
4. **"`VIR INST GF SERVICES N FACT 0510` : qui est GF SERVICES ?"**
   → `solde_client` resolves the bank alias to the customer.
5. **"Fais le lettrage de tous les paiements de novembre et donne-moi un tableau avec ton niveau de confiance."**
   → batch: one `rapprocher_paiement` per line, low-confidence lines flagged for review.

The tools are read-only: the agent proposes matches, a human posts them.
