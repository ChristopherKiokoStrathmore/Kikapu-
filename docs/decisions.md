# Decisions and assumptions

Every assumption and design decision, newest last. ASSUMPTION means a reasonable default to check. OPEN means it waits
for the church. Brief section numbers refer to the build brief.

## Stack

- **D1. Node 24 LTS, not Node 20.** The brief (section 17) says Node 20. Node 20 reached end of life in April 2026 and
  Vercel rejects new deployments that target it. CI and Vercel use Node 24; `package.json` says `>=22`.
- **D2. Django 5.2 LTS.** The brief says Django 5.x; 5.2 is the long-term-support release.
- **D3. reportlab for PDFs, not weasyprint.** reportlab ships pure Python wheels. weasyprint needs Pango and Cairo
  system libraries on the Railway image, which is one more thing to break.
- **D4. Dependencies implied but not listed in section 1.** These are needed by sections 10, 16 and 17 and are added
  without asking: `pytest-cov` (coverage gate), `workbox-precaching` and `workbox-routing` (the injectManifest service
  worker), `jsdom`, `fake-indexeddb`, `@testing-library/react`, `@testing-library/jest-dom`, `openapi-typescript`,
  `@playwright/test`, `@vitejs/plugin-react`, ESLint plugins for React and TypeScript. Please review.
- **D5. No `django-stubs`.** mypy runs with `ignore_missing_imports` for Django and DRF instead of adding a new
  dependency. ASSUMPTION: add `django-stubs` later if you want stricter typing.
- **D6. `DATABASE_URL` is parsed by a small function** in `config/settings/base.py`, so `dj-database-url` is not needed.
- **D7. Python dependencies are managed with uv** (`pyproject.toml` and `uv.lock`). A `requirements.txt` is exported for
  any builder that prefers it.

## Data model

- **D8. Device label and short code are unique per event**, not globally (brief 6.1 says `unique=True`). The system is
  meant to run more than one event.
- **D9. `Event.date`** is added. Tokens expire at the end of the event day (brief 7.1) and registration is "only on the
  day" (brief 3.1), so the event needs a date.
- **D10. `Device.install_id`.** A phone generates its own install id once. At first PIN login it claims a device label
  that the administrator created (for example "Desk 3"). A label already claimed by another phone is refused with
  `device_taken`; the administrator can release it. `X-Device-Id` carries the server's device id.
- **D11. `Person.parents_elsewhere`** records the day plan's "doesn't come to this church" box. A youth whose parents
  both come elsewhere registers as their own house.
- **D12. `Household.display_name`, `registered_by` and `device`** are stored so cards and reports need no extra joins.
- **D13. `Household.merged_into`.** A merge moves every person into the target house and keeps the old row with its
  key, so the old phone number still finds the family and cannot be registered again. If the merged-away house had
  already collected, its handout moves to the target house; if both had collected, a conflict is recorded for the
  administrator.
- **D14. Flags carry a `details` JSON** (candidate households, the other desk, the time), plus `resolved_at`.
- **D15. `Handout.vouched_by`, `outside_range`, `copy_age_seconds`, `source` and `guest_slip_number`.**
  - `vouched_by` records the named deacon who vouched when someone collects for another house (day plan: "Granny
    can't come").
  - `outside_range` marks a handout outside that lorry's surname split.
  - `copy_age_seconds` records how old the phone's copy was.
  - `source` is `app` or `paper`.
  - `guest_slip_number` keeps the slip after a guest is purged, so the check constraint becomes "household set exactly
    when the basket is not a guest pack" and the guest link can be cleared by the purge.
- **D16. Blocking and non-blocking flags.**
  - Blocking flags turn a house orange, and the lorry only serves green: `near_match`, `possible_duplicate`, `church_id`
    (no phone), `shared_phone`.
  - Non-blocking: `large_size` (the house collects a standard basket until a deacon confirms large), `parked_youth`
    (has no house), `offline_conflict` (for the administrator).
- **D17. A large basket needs both** size at or above the cut-off and a named deacon's confirmation. If the cut-off
  changes before handout starts, suggestions are recomputed.
- **D18. Audit log foreign keys use `PROTECT`.** Deleting a staff member, device or event with audit rows is refused;
  deactivate instead. Otherwise Django would try to update or delete audit rows, which the trigger forbids. The trigger
  blocks `UPDATE` and `DELETE`; `TRUNCATE` stays possible so the test suite can reset the database.

## Rules and API

- **D19. Extra error codes.**
  - `pin_invalid` (401) for a wrong PIN, with tries left.
  - `needs_deacon` (409) when the house is orange.
  - `event_not_live` (409).
  - `device_taken` (409) and `device_unknown` (404) at login.
  - `reason_required` (400).
  - `depends_on_rejected` (409) for an action whose create was rejected.
  - `event_live` (409) when SMS sending is tried while the event is live.
- **D20. Handout does not require "handout started".** The runbook's morning test ("test one handout and void it")
  must work before the lock. The handout needs `event.status == live` and a green house, exactly as brief 6.3 says.
- **D21. Every refused second claim creates a conflict row**, online or offline, so the 20-concurrent test sees 19
  conflicts (brief 6.3).
- **D22. Voiding a handout is Admin only** and needs a reason.
- **D23. Rate limits count requests.** 120 per minute per device on `/actions` counts batches of up to 50 actions, not
  single actions, and the 60 per minute guest limit applies to the online `POST /guests`. A phone that was offline for
  20 minutes must always be able to sync its outbox; rejecting a guest registration would lose a person who already
  holds a physical slip.
- **D24. Rate-limit counters live in the database cache** (`createcachetable` runs before deploy), so the limits hold
  across Gunicorn workers.
- **D25. Lorry phones get `key_hash`**, an HMAC of the E.164 phone number with a per-event secret. A full number typed at
  the lorry is matched offline without the number being on the phone. A hash of a phone number is still personal data,
  so it is only sent to lorry and admin roles, and only for one day. ASSUMPTION: acceptable. Remove it and the lorry
  falls back to name and last-3-digits search offline.
- **D26. Packs left reserve the members' baskets first.**
  - item available for guests = current item left minus the recipes still owed to member houses that have not
    collected.
  - current item left = latest hourly count minus recipes handed out since that count, plus deliveries since then; with
    no count yet, delivered minus handed out.
  - Handouts are placed in time by their corrected device time, so a late offline sync does not invent a gap.
- **D27. The gate closes itself** when the close rule holds after a guest registers (`close_rule: "packs_le_pen"`).
  Setting `close_rule: "manual"` keeps the warning but leaves closing to a person.
- **D28. `/sync` sends only the newest change per record** after the cursor (`DISTINCT ON` over everything up to the
  head, then pages by id). Older versions of a record add nothing, because each change carries the full record, so
  `since=0` is a true snapshot in pages.
- **D29. The change-log cursor.** A plain bigserial can commit out of order. Every transaction that writes `ChangeLog`
  takes `pg_advisory_xact_lock` for its event first, so change-log ids commit in order. Writes are a few per second, so
  serialising them costs nothing noticeable.
- **D30. SMS sending is refused while the event is live**, which enforces "never from a request on the day".
- **D31. Search requests are not access-logged** in production (Gunicorn's access log stays off), because
  `/households/search?q=` carries phone numbers.

## Front end

- **D32. System font stack**, no web fonts: nothing to download, works offline, fits the CSP.
- **D33. Sentry in the browser is loaded lazily** and only when `VITE_SENTRY_DSN` is set, to keep the initial bundle
  under 170 KB gzipped.
- **D34. The local search is fuzzy.** Prefix tokens first, then an edit-distance pass, so "Kiris" still finds Chris (day
  plan).
- **D35. Re-check on save has two layers.**
  - The desk checks its own copy before saving: "Kevin Otieno was just added at Desk 2. Link them?" Link adds the
    person to that house, which a desk may do.
  - The server checks again after sync and raises `possible_duplicate` for a deacon. This catches races between desks
    whose data had not synced yet.

## Added while building (21 December)

- **D36. A basket handed over from a copy that was still green is recorded.** The server refuses an orange house with
  `needs_deacon`, except when the house was flagged after the lorry phone's copy was made (the phone sends
  `copy_age_seconds`) and the house already existed in that copy. Then the person at the lorry saw a green card and the
  basket has gone: refusing would lose the record and let the family collect again later. The handout is kept and an
  `offline_conflict` flag goes to the administrator. Paper catch-up ticks are always recorded the same way.
- **D37. Vouching at the lorry** ("Granny can't come") records the named deacon chosen from the list on the phone. The
  deacon does not type a PIN on the lorry phone. ASSUMPTION: acceptable, because it is logged by name and shows in the
  report per deacon. The server still refuses a deacon vouching for their own family.
- **D38. A guest pack can be ticked by slip number before the gate's registration reaches the server.** A second partial
  unique index (`uq_one_live_pack_per_slip`) guards one live pack per slip, and registering the slip later links the
  pack to the guest.
- **D39. Railway builds from `api/Dockerfile`, not Railpack.** Railway's schema marks Railpack experimental and its
  Python and uv handling is not fully documented; the default Django start command also migrates on every start. The
  Dockerfile is deterministic and is the one docker compose uses for end-to-end tests. Railway also says config as
  code (`railway.json`) is deprecated, working for existing services until 1 January 2027, so the same settings are
  listed in `docs/runbook.md` to set in the dashboard. The service root directory is `/api` and the config file path
  is `/api/railway.json`. The pre-deploy command is `python manage.py predeploy` (migrate, then the cache table).
- **D40. Sentry 3 has no `send_default_pii`.** `config/sentry.py` turns off the equivalent `data_collection` options
  (user info, cookies, bodies, query strings, query data, frame variables) and keeps the `before_send` scrubber.
- **D41. Action results hold no personal data.** `/actions` returns status, flags and ids only. Full records reach a
  phone only through `/sync`, which is masked per role.
- **D42. A server error stops the rest of a batch.** Later actions in that batch come back `not_processed` and are sent
  again, so an action is never refused as `depends_on_rejected` just because an earlier one has not run yet.
- **D43. Guest data leaves nothing behind.** Guest audit rows carry slip numbers and ids only, because the audit log can
  never be purged. `purge_guests` also deletes the guests' feed rows and stored actions, and blanks the phone number
  on their texts. Handouts keep the slip number for the counts.
- **D44. mypy runs without `django-stubs`** (D5), so the `arg-type` and `dict-item` checks are off: without stubs mypy
  reads `TextChoices` members as tuples. Turn them back on when `django-stubs` is added.
- **D45. The local and CI database runs with `fsync` off** (`docker-compose.yml`), because Docker's virtual disk made
  every commit take over 100 ms. Never in production.
- **D46. `staff_id` in an action is the staff member's numeric id**, as returned by `/auth/pin`.
- **D47. Named deacons get the review flags in their feed whatever their role**, so a deacon on a Gate login can review.
- **D48. Moving the phase to 5 (Hand over) starts handout**, which sets the lock, if it has not been started already.
- **D49. Staff codes are unique per event**, like device labels (D8), so the system can run another event.
- **D64. Staff sign in with their own phone number and PIN** (22 Dec 2026, at the user's request), stored normalised in
  `staff_code` like a household phone, so 0712 345 678 and +254712345678 are the same person. The API field keeps its
  name to avoid touching the outbox. Other phones never see a staff member's number: handovers, conflicts, the deacon
  list and the internal export show the person's name instead (CLAUDE.md: mask phone numbers).
- **D65. A developer role reads everything and changes nothing by default** (22 Dec 2026, at the user's request). The
  developer sees exactly what the administrator sees, unmasked. Writes are refused unless they unlock editing for
  15 minutes with a reason ("break-glass"). The window, the reason and every change are in the audit log. This is a
  time window, not the per-record unlock first asked for, because per-record locks would touch every screen just
  before the freeze. Only the developer reaches /api/v1/system/: status, alerts, live sessions, phone blocking,
  CSV exports and a JSON backup with no PIN or token hashes. The fairness rules still bind the developer.

## Added while building the web app (21 and 22 December)

- **D50. Slip numbers are not unique in the phone's copy.** Two gate phones can briefly hold the same slip number before
  the server refuses one (`slip_taken`); a unique local index would make the server's copy fail to save. The server's
  unique constraint is the guard.
- **D51. Phone health on the board is amber, "Check this phone", never red**, because red means Collected.
- **D52. The app icon is a basket, not the church's mark** (docs/brand.md). The manifest says "Kikapu: church food
  day", short name "Kikapu", the name you chose, instead of the brief's "Food day".
- **D53. Success messages are royal blue with a tick**, a separate banner kind, so a successful hand-over never looks
  like a status colour and never like Collected.
- **D54. Responses are parsed with `zod/mini`**, which tree-shakes; the first load is 126.6 KB gzipped of the 170 KB
  budget.
- **D55. Versions held back on purpose:** React Router 7 (8 needs React 19; the brief fixes React 18), TypeScript 6.0
  (typescript-eslint supports below 6.1), jsdom 26 (newer needs Node 24.15; this machine has 24.11). Node 24 (D1).
- **D56. Lorry and admin sign-ins receive the event's key-hash secret (`key_secret`)**, which D25 needs: the phone
  hashes a typed whole number and matches it against the masked keys. RISK: a phone holding the secret and every
  house's hash lets anyone who copies its storage recover every member's phone number by trying all Kenyan mobile
  numbers, which takes minutes at most on a laptop. Masking then protects against looking at the screen, not against a
  stolen or copied phone. To switch it off, stop sending `key_secret` in `apps/accounts/services.py`: lorry search then
  falls back to the last 3 digits, shown with names to confirm (built and tested). DECIDED 22 December: off.
  No phone receives the secret; the lorry matches the last 3 digits and confirms by name.
- **D57. Dates come from Nairobi time, never from UTC.** `now().date()` is the UTC date, which is still yesterday until
  3 am in Nairobi. A sign-in between midnight and 3 am on any day after the event's date got a token that had already
  expired, so a close-out running past midnight would have locked the administrator out until 3 am. On the event's
  own date the event date sets the expiry, so the day itself was not affected. `seed_demo` (which made the end-to-end
  test hit it at 00:05 on 22 December) and the guest purge, up to 3 hours early, had the same mistake.
  `apps/core/timeutil.today()` and `local_date()` are used instead, and
  `test_a_token_issued_after_midnight_lasts_until_that_night` keeps it fixed.
- **D58. Signing in to a different event holds back what is waiting from the old one.** Those actions are marked not
  saved (`other_event`) and listed, never sent under the new event's sign-in. A new role in the same event clears the
  copy and lays the waiting actions on it again.
- **D59. No public source maps.** Vercel would serve them to anyone. Turn them on together with a Sentry upload step.
- **D60. The administrator's screens read the server directly** (TanStack Query, a separate chunk) and need a
  connection. Paper catch-up is an action, so it goes through the outbox like every other change.
- **D61. The end-to-end tests block the service worker** and run against their own database (`kikapu_e2e`, through
  `web/scripts/e2e-api.sh`), so local data is never touched. Reloading offline is therefore not tested automatically:
  check it by hand on a real phone (runbook, the day before).
- **D62. Backups are taken by hand** (`backup` workflow): `pg_dump` in custom format, encrypted with `age` to the data
  owner's public key, kept 14 days as a workflow artifact. Needs `PRODUCTION_DATABASE_URL` and
  `BACKUP_AGE_RECIPIENT` in a GitHub environment called `production`.
- **D63. The load script (`load/k6-day.js`) has not been run yet**: k6 is not installed here. Run it against a seeded
  copy, never production.

## OPEN (brief section 20)

- O1. Named data owner (likely the administrator).
- O2. Are children counted, for guest packs and for ink? Default `count_children: false`.
- O3. The guest rule. Default: one pack per registered guest.
- O4. The closing rule. Built as settings; defaults as in the brief.
- O5. Who may collect for a house. Default: anyone in the house; others only with a named deacon's vouch.
- O6. The named deacons, and whether vouching sits on Desk or Gate logins (as built) or a separate role.
- O7. How long member data is kept after the day. Not deleted automatically.
- O8. Church-owned phones or people's own phones.
- O9. The SMS code check at the gate. Off, not built (`sms_code_check: false`).
- O10. Web address: a church subdomain or the default addresses.
- O11. The second signer for the delivery count, and the second operator.

## D66. Practice mode is a twin event, not an is_practice flag

The spec allowed either. Everything in Kikapu is already scoped to an event, so a twin event linked by
`Event.practice_of` keeps practice households, hand-overs and stock out of real totals, reports, exports and the
real duplicate check by construction, with no filter to forget. `Event.practice_on` on the real event sends every
phone's reads and new actions to the twin. Staff and phone labels stay on the real event. Each outbox action
carries the event it was made in (`X-Event-Id`), so an action saved before a switch still lands where it was made.
Practice can't start once real hand-overs exist. The audit log is append only, so wiping deletes the twin's data,
closes the twin and starts a fresh one if practice is still on; the wipe is logged on the real event. Phones see a
new event id in the sync reply, clear their copy and pull again.

## D67. Staff are managed in the app, with a default PIN that must be changed

Admin and developer can add, edit, deactivate, reactivate and reset staff on the Staff screen, without
break-glass: this is the one exception to the developer being read-only. Nobody is ever deleted. New and reset staff
get PIN 1234 (hashed like every PIN) and `must_change_pin`; the server refuses every call but the PIN change and
sign-out until they choose their own. A new PIN is 4 to 6 digits and not 1234, 0000, 1111 or the last 4 digits of
their phone. Every change is audited with before and after values, never a PIN or hash. Known risk: until a new
person signs in, anyone who knows their phone number and the default PIN can sign in as them. Add people shortly
before they need to sign in, and check the Staff screen for anyone still on the starting PIN.
Sign-in always needs internet; the only offline PIN check is the idle lock, which uses the PIN typed at this
session's sign-in and is updated when the PIN changes.
