# Remote MCP server: let anyone connect their Claude by URL

`src/http.ts` serves the same tools over **Streamable HTTP**, stateless, read-only, no auth (the data is synthetic):

| Endpoint | |
|---|---|
| `POST /mcp` | tools v2 |
| `POST /v1/mcp` | tools v1, to compare |
| `GET /health` | liveness + DB check |

A tester needs nothing installed: they add the URL as a custom connector in Claude.

## For the tester

Live instance: `https://mcp-lettrage.vercel.app/mcp` (v2) and `https://mcp-lettrage.vercel.app/v1/mcp` (v1).

1. In claude.ai: **Settings → Connectors → Add custom connector**. Name `Lettrage`, URL `https://<host>/mcp`. Custom connectors may depend on your Claude plan.
2. Enable it in a conversation (tools menu), then try:
   - *"Quels paiements reçus ne sont pas encore lettrés ?"*
   - *"Lettre la ligne VIR SEPA MARTIN & FILS F549 F505 F469."*
   - *"Et VIR RECU COUVERTURE MICHE ?"*
   - *"Fais le lettrage des 20 premiers paiements de novembre et donne-moi un tableau avec ton niveau de confiance."*
3. To feel the difference, add a second connector `Lettrage v1` with `https://<host>/v1/mcp` and ask the same questions.

The connector is account-wide, so it also works in Claude Desktop and on mobile.

## Deploying it

Two pieces: a Postgres database and the Node server.

### 1. Database (any hosted Postgres with `pg_trgm` and `unaccent`, e.g. Supabase or Neon)

Seed it from your machine. The schema creates the extensions when the role is allowed to.

```powershell
$env:DATABASE_URL = "postgres://...hosted..."
npm run db:seed
```

Set `DB_READ_ONLY=1` on the server: every session then refuses writes (`default_transaction_read_only`), whatever the role. For defence in depth, also give the server a **read-only** role. It cannot read the ground-truth schema, so the agent cannot see the answers:

```sql
CREATE ROLE lettrage_lecture LOGIN PASSWORD '...';
GRANT USAGE ON SCHEMA public TO lettrage_lecture;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO lettrage_lecture;
```

### 2. Server (Vercel, or any host that runs a Dockerfile or Node 20+: Render, Fly.io, Railway…)

The live instance runs for free on **Vercel (Hobby) + Neon (free Postgres)**. Import the GitHub repository into Vercel (the `vercel.json` and `api/index.js` serverless entry point are picked up automatically), add the Neon integration from the Vercel marketplace (it injects `DATABASE_URL`), set `DB_READ_ONLY=1`, `SEED_IF_EMPTY=1` and `ALLOWED_HOSTS=<your-project>.vercel.app`, then redeploy. The first request seeds the empty database under an advisory lock, so concurrent cold starts cannot seed it twice.

Elsewhere (Docker or a plain Node process):

- Build: the repository's `Dockerfile` (or `npm ci && npm run build`, start `npm run start:http`)
- Environment:
  - `DATABASE_URL`: the read-only role's connection string
  - `DB_READ_ONLY`: `1`
  - `SEED_IF_EMPTY`: `1` to load the synthetic dataset at startup when the database is empty (no need to expose the database publicly to seed it)
  - `ALLOWED_HOSTS`: the public hostname, e.g. `mcp-lettrage.onrender.com` (Host-header check)
  - `RATE_LIMIT_PER_MIN` (optional): requests per minute per IP, default 60
- Health check path: `/health`

Free tiers that sleep when idle add a cold start of up to a minute on the first call; the first tool call from Claude may time out once and then work.

### Quick and temporary: a tunnel from your own machine

For a one-off test session, run the HTTP server locally and expose it with a tunnel (for example `cloudflared tunnel --url http://localhost:3000`, which prints a temporary `https://….trycloudflare.com` URL). It works only while your machine and the tunnel are running.

```powershell
npm run build
npm run start:http      # http://0.0.0.0:3000/mcp
```

## Local check

```bash
npm run dev:http                     # tsx, port 3000
curl http://localhost:3000/health    # {"ok":true,"releves":461}
npm test                             # tests/http.test.ts connects a real MCP client over HTTP
```
