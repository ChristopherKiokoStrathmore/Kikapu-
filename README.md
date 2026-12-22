# Kikapu

Kikapu (Swahili for "basket") registers households and hands out food baskets at a church food day. It runs as an
installable web app on about 14 phones and a laptop, keeps working without signal, and holds one rule above all:
**every household collects exactly once.**

Everything belongs to an Event, so the same deployment can run the next food distribution too.

- `api/`: Django 5.2 and Django REST Framework, PostgreSQL 16, on Railway.
- `web/`: React 18, TypeScript and Vite, an offline-first PWA (IndexedDB through Dexie, an outbox, a service worker),
  on Vercel.
- `docs/`: the plan (`implementation-plan.md`), every decision and assumption (`decisions.md`), the day itself
  (`runbook.md`) and the colours (`brand.md`).

## How it holds the rule

- The server decides. Every rule lives in `api/apps/*/services.py` inside a transaction; the phones only show it.
- A hand-over locks the household row, is idempotent by the phone's action id, and a partial unique index is the last
  guard. Two phones handing over the same house offline: one wins, the other is told who, where and when, and the
  administrator sees the conflict (tested end to end).
- Each phone saves first and sends later. Its outbox survives closing the app, losing signal and signing out.
- Colour always comes with a word and an icon. Red means Collected and is never decoration.

## Run it locally

Needs Docker, [uv](https://docs.astral.sh/uv/) and Node 24 with pnpm (`corepack enable`).

```sh
docker compose up -d db
cd api && uv sync && uv run python manage.py migrate && uv run python manage.py createcachetable
uv run python manage.py seed_demo --live      # demo data; every demo PIN is 1234
uv run python manage.py runserver
```

```sh
cd web && pnpm install && pnpm dev            # http://localhost:5173, /api goes to :8000
```

Sign in with a phone label (for example `Desk 1`, `Lorry 1`, `Gate 1`, `Admin 1`) and a demo staff phone number
(`0700000101` desk, `0700000201` lorry, `0700000301` gate, `0700000401` admin).

## Checks

```sh
cd api && uv run ruff check . && uv run ruff format --check . && uv run mypy . && uv run pytest
cd web && pnpm lint && pnpm typecheck && pnpm test && pnpm build && pnpm size
```

End to end (two flows: desk to lorry, and two offline lorry phones on one house):

```sh
cd web && bash scripts/e2e-api.sh             # its own database, kikapu_e2e; leaves local data alone
cd web && pnpm e2e                            # another terminal; PW_CHANNEL=chrome uses an installed Chrome
```

GitHub Actions runs the same: `ci.yml` on every push and pull request, `e2e.yml` on pull requests, and `backup.yml`
by hand.

## Deploy

**API on Railway.** New service from this repository, Root Directory `/api`, config file `/api/railway.json`. Add a
PostgreSQL 16 database. Set the variables listed in `api/.env.example` (at least `SECRET_KEY`, `DATABASE_URL`,
`ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS`, `CSRF_TRUSTED_ORIGINS`). Migrations run before each deploy
(`python manage.py predeploy`); the health check is `/api/v1/healthz`.

**Web on Vercel.** Import the repository with Root Directory `web`; `vercel.json` sets the build. Set `VITE_API_URL`
to the Railway address (without `/api/v1`), and add that address to the API's `CORS_ALLOWED_ORIGINS` the other way
round.

Secrets live only in Railway and Vercel settings. The `.env.example` files list every variable; never commit real
values.

## The day

Follow `docs/runbook.md`: install on every phone the day before, sign in once, keep two spares signed in, take the
encrypted backup before opening, at lunch and after closing, and keep the printed fallback list at every lorry. If
the system fails, the paper list carries on and Admin, Paper catch-up enters the ticks afterwards.
