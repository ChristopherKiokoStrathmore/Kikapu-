# Kikapu: implementation plan

Kikapu (Swahili for "basket") is the registration and handout system for the church food day described in three
source documents: the **build brief** (`Food-day-app-Claude-Code-build-prompt.pdf`), the **system design**
(`Food-day-app-system-design1.pdf`) and the **day plan** (`Christmas-food-day-plan1.pdf`, with its interactive
walkthrough). This plan says how the system is built, deployed and run, in what order, and what is deliberately left
until after the day.

## 1. The constraint that shapes everything

- The brief's example timestamps put the food day on **Friday 25 December 2026**. Confirm this date. This plan was
  written on Monday 21 December.
- The brief's own runbook freezes code **three days before** (Tuesday 22 December) and calls for a dress rehearsal on
  staging, with real phones, in the church compound.
- The brief's process (milestones M0 to M9, one reviewed pull request each) therefore cannot run as written. The plan
  below compresses it: build the day-critical path now, deploy on Tuesday, rehearse on Wednesday, install the phones on
  Thursday.
- **The printed fallback list is the real safety net this year.** It is part of the day-critical scope and is tested like
  everything else.

## 2. Scope

### Day-critical: must work on the day

| Milestone | What | Done when |
| --- | --- | --- |
| M0 Scaffold | Monorepo, linters, CI, docker-compose, `/healthz`, installable PWA shell | CI green; PWA installs |
| M1 Data model and auth | All models and migrations, append-only audit trigger, PIN login with lockout, roles, `seed_demo` | Role matrix tests pass |
| M2 Registration | Desk search and register, auto-link, flags, church ID, re-check on save | Rules 3 and 10 tested |
| M3 Offline engine | Dexie, outbox, `/actions`, `/sync` with the safe cursor, badge, backoff, clock offset, local PIN lock | Register offline, sync, no loss |
| M4 Review and sizes | Deacon review, own-household block, cut-off preview, lock at handout start, fallback list PDF | Rules 4 and 5 tested |
| M5 Stock and handout | Delivery and hourly counts, recipes, handover screen, partial unique index, conflicts, surname split, paper catch-up | 20-concurrent-handouts test passes |
| M6 Guests and gate | Guest form with consent and slip, packs left, warn and close, reopen, Admin board with devices and ink | Rules 7 and 8 tested |
| M8 Hardening (essentials) | Security headers, rate limits, Sentry scrubbing, accessibility pass, performance budgets | Checks in CI |

### After the day: from 26 December

| Milestone | What |
| --- | --- |
| M7 Reports and SMS | Reports tab, donor Excel (no personal data, tested), internal export (audited), summary PDF, SMS outbox build and send (sandbox first), guest purge |

M7 is built in this push as well, but nothing on the day depends on it. If anything in it is not ready, it waits.

### Reusable for other church events

Everything hangs off an **Event**: its name, date, phase, stock items, recipes and settings. Staff, devices, households
and guests all belong to one event. The same deployment can run the Christmas food day, an Easter distribution or any
other handout. Nothing is hard-coded to Christmas.

## 3. Brand: CHRISCO blue and white

No central CHRISCO brand guide is published online. The values below are the named brand tokens in the stylesheet of
the CHRISCO Church Thika branch website (`chriscochurchthika.org`), whose `theme-color` and favicon also use the navy.

| Token | Hex | Use in Kikapu |
| --- | --- | --- |
| Navy (`--color-navy`) | `#000F66` | App bar, headings, PWA `theme_color`, icon background |
| Royal (`--color-royal`) | `#263996` | Primary buttons, links, selected tabs |
| Top bar (`--color-topbar`) | `#000A47` | Status bar strip, pressed states |
| White (`--color-white`) | `#FFFFFF` | Background, text on navy |
| Flame gold (`--color-flame-gold`) | `#FFD54A` | Focus ring on navy only |
| Brand red (`--color-brand-red`) | `#BF0A30` | **Not used in the app**: red means "Collected", and this red is only 6.4:1 with white |

Status colours are functional, not brand colours. Each status always shows a colour, a word and an icon, at 7:1 or
better: grey `#474D55` Not registered, green `#166534` Ready to collect, red `#991B1B` Collected, orange `#F59F00` (dark
text) Needs a deacon, purple `#4C2A9E` Guest. Full table in [`docs/brand.md`](brand.md).

## 4. Architecture

The architecture follows the brief and the system design. The main change from them is the Node version (section 6).

```
Phones and the admin laptop (PWA in the browser)
  service worker: app shell works with no signal
  IndexedDB (Dexie): that role's copy of the list + the outbox
  outbox: every action has a client id, so a resend is never doubled
        |  HTTPS, Bearer token, sync every 5 s
        v
Railway: Django 5.2 + DRF (Gunicorn)  ---->  PostgreSQL 16 (private network, no public address)
  all fairness rules in services.py, inside transactions
  partial unique index: one live handout per household
  append-only audit log (database trigger)
  change log feed with an advisory lock, so the sync cursor never skips a row
        |
        v
Africa's Talking SMS, sent by the administrator after the day, from an outbox table
```

Vercel serves the PWA as static files from `web/`. GitHub Actions runs lint, types, tests and build on every pull request.

## 5. Build order and calendar

| When | Work | Done when |
| --- | --- | --- |
| Mon 21 Dec | Build M0 to M6 and M8 essentials, plus M7. Tests green locally. Push to GitHub | CI green on the pull request |
| Tue 22 Dec | Deploy staging and production (Railway, Vercel). Create the production event, staff, PINs, device labels. Record slip books. **Code freeze at the end of the day** | Staging `/healthz` live, PWA installable from the production URL |
| Wed 23 Dec | Dress rehearsal on staging: `seed_demo --households 300 --guests 600 --children`, real phones in the compound, one planned network cut. Fix real bugs only | Every role completes its part of the day; no double handout |
| Thu 24 Dec | Install on every phone, log in once, grant persistent storage. Two spares logged in. Test the backup workflow. Train the second operator | Every badge says Online; backup file decrypts |
| Fri 25 Dec | The day, following `docs/runbook.md` | Every household collects exactly once |
| From Sat 26 Dec | Reports tab, donor Excel, SMS to consenting guests, guest purge after 30 days, scale Railway down | Donor file sent; texts sent; guest data deleted on its date |

## 6. Deviations from the brief, and why

Each is also logged in [`docs/decisions.md`](decisions.md).

1. **Node 24, not Node 20.** Node 20 reached end of life in April 2026 and Vercel no longer accepts new deployments that
   target it.
2. **Django 5.2 LTS** (the brief says 5.x).
3. **reportlab, not weasyprint**, for PDFs: pure Python wheels, no Pango or Cairo system libraries to install on Railway.
4. **Device label and short code are unique per event**, not across all events, so the system can be reused.
5. **`Handout.vouched_by`**: "collect for someone else" (the bedridden grandmother case) records the named deacon who
   vouched. The day plan asks for this; the brief's model had no field for it.
6. **`Person.parents_elsewhere`**: the day plan's "doesn't come to this church" box for youths.
7. **`Household.merged_into`**: a merged household keeps its row, so its phone number still finds the family.
8. **Extra error codes**: `pin_invalid`, `needs_deacon`, `event_not_live`, `device_taken`, `device_unknown`,
   `reason_required`, `depends_on_rejected`.
9. **Rate limits count requests, not actions**, so a phone that was offline for 20 minutes can always sync its outbox.
10. **Lorry phones get a salted hash of each phone key**, so a full number typed at the lorry can be matched offline
    without the number itself being on that phone.
11. **Dependencies the brief implies but does not list** in section 1: `pytest-cov`, Workbox modules, `jsdom`,
    `fake-indexeddb`, Testing Library, `openapi-typescript`, Playwright, ESLint plugins.

## 7. Testing

- **API (pytest, real PostgreSQL 16):** every rule in brief section 4, every endpoint for every role, idempotent replay of
  every action type, out-of-order and dependent actions, the 20-concurrent-handouts test, lock after handout, packs
  left, the closing rule, the ink formula (1,500 people and 2 desks gives 8), phone normalisation and matching, the
  audit trigger, the donor Excel, and the guest purge.
- **Web (Vitest):** outbox state machine, backoff, clock offset, local search index, church ID counter, local PIN
  verifier and lockout.
- **End to end (Playwright):** happy path per role, and two offline lorry phones handing out to the same household.
- **Load (k6):** 14 phones polling every 5 seconds, 6 desks, 2 lorries, 1 gate, for 30 minutes against staging.

## 8. Deployment

This needs your logins. The CLIs on this machine are logged out.

1. `vercel login` and `railway login`.
2. Railway: one project, `staging` and `production` environments, each with a Django service (root `api/`) and a
   PostgreSQL service. Variables are listed in `api/.env.example`.
3. Vercel: one project with root `web/`. Set `VITE_API_URL` per environment.
4. Point `CORS_ALLOWED_ORIGINS` at the Vercel production URL, and tighten the CSP `connect-src` in `web/vercel.json` to
   the real API domain.

## 9. Decisions waiting for you

These are brief section 20's open questions. The code ships with a safe default for each and changes nothing else.

| Question | Default in the code |
| --- | --- |
| Who is the named data owner? | Administrator (documented, not enforced in code) |
| Are children counted for guest packs and ink? | `count_children: false` |
| The guest rule | One guest pack per registered guest |
| The closing rule | Close when packs left are at or below people in the pen; warn 10 minutes before (floor 20) |
| Who may collect for a house? | Anyone from the house; anyone else only with a named deacon's vouch |
| Who are the named deacons? | Set per staff member in Django admin (`is_named_deacon`) |
| How long is member data kept? | Not deleted automatically (OPEN) |
| Church phones or people's own? | Works with either; logout wipes local data |
| SMS code check at the gate | Off (`sms_code_check: false`), not built |
| Web address | Default Vercel and Railway addresses |
| Second signer and second operator | Free-text second signer on delivery counts |

## 10. Risks

| Risk | Mitigation |
| --- | --- |
| No time for the full rehearsal | Rehearse on Wednesday even if short; paper list printed after Phase 2 regardless |
| Two offline lorry phones serve the same house | Surname split per lorry, ink check at the lorry, server keeps the first handout and records a conflict |
| iOS clears storage of sites not on the home screen | Install every phone to the home screen and open it the day before |
| A phone dies | Two spare phones logged in from the morning; a swapped phone shows how old its copy is |
| The API is down | Paper list takes over; paper catch-up screen keys every tick in before the app is used again |
| Common names trip the duplicate check | Threshold is a setting (`name_match_threshold`, default 90); deacons clear flags in Phase 2 |
