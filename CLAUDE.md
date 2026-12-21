# CLAUDE.md: Kikapu

Kikapu (Swahili for "basket") is the registration and handout app for a church food day: an offline-first PWA used on
about 14 phones for one long day. **The one rule that matters most: every household collects exactly once.**
It is reusable: everything belongs to an Event, so the same deployment can run any church food distribution.

## Layout
- `api/`: Django 5.2 + DRF on Railway, PostgreSQL 16. Apps: core, accounts, registry, stock, handout, guests, sync,
  reports, sms.
- `web/`: React 18 + TypeScript + Vite PWA on Vercel. Dexie (IndexedDB) and an outbox; `src/sw.ts` service worker.
- `docs/implementation-plan.md`: the plan. `docs/decisions.md`: every assumption and design decision.
  `docs/runbook.md`: the day. `docs/brand.md`: CHRISCO colours and status colour rules.

## Commands
- Database: `docker compose up -d db`
- API: `cd api && uv sync && uv run python manage.py migrate && uv run python manage.py seed_demo && uv run python manage.py runserver`
- Web: `cd web && pnpm i && pnpm dev`
- Tests: `cd api && uv run pytest`, `cd web && pnpm test`, `cd web && pnpm e2e`
- Lint: `cd api && uv run ruff check . && uv run ruff format --check . && uv run mypy .`, `cd web && pnpm lint && pnpm typecheck`

## Rules for working here
- Rules are enforced on the server in `apps/*/services.py` inside transactions, never only in the UI.
- The handout path (`apps/handout/services.py`) must keep:
  - idempotency by client action id;
  - `select_for_update` on the household;
  - the partial unique index as the final guard.
  Do not change it without running the concurrency test.
- Every fairness change writes `AuditLog` and `ChangeLog` in the same transaction. ChangeLog inserts take the event
  advisory lock (`apps/core/changelog.py`).
- Primary keys are UUIDv7 from the client for anything created offline.
- Never cache `/api/*` in the service worker. Never auto-reload while the outbox has items.
- Mask phone numbers in API responses per role (`apps/sync/projection.py`).
- The donor Excel holds totals only.
- Writing style:
  - British English in user-facing text;
  - every string goes in `web/src/copy/en-GB.ts`;
  - no em-dashes;
  - example names only in fixtures and tests.
- Colours: brand navy `#000F66` and royal `#263996` for chrome only. Status colours always come with a word and an
  icon. Never use red decoratively: red means Collected.
- Ask before:
  - adding dependencies;
  - changing models after M1;
  - building anything marked OPEN in `docs/decisions.md`.
- After the code freeze, only fix bugs. `min_app_version` stays fixed.
- Never commit secrets. Keep `.env.example` files current.
