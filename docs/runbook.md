# Runbook: the food day

Times are typical. The app never hard-codes them: the administrator moves the event phase forward.

## Three days before

- Code freeze. After this, only fixes for real bugs. `min_app_version` stays fixed.
- Create the production event in Django admin (status `setup`, date, name), or run
  `python manage.py create_event --name "Christmas food day" --date 2026-12-25`.
- Create staff and PINs: each person signs in with their own mobile number and a 4 to 6 digit PIN, one role each
  (Desk, Lorry, Gate, Admin): `python manage.py create_staff --phone 07XXXXXXXX --name "..." --role desk`. Easier: add them on the Staff screen (admin or developer), or add `--default-pin` here. Either way their PIN is 1234 and they choose their own at first sign-in, which needs internet.
  Tick `is_named_deacon` for the 3 or 4 named deacons and set their own household once it is registered.
- Create device labels (Desk 1 to Desk 7, Lorry 1, Lorry 2, Gate 1, Admin 1, Spare 1, Spare 2), each with a unique
  short code (D1, L1, G1, A1, S1 and so on).
- Print and stamp the numbered guest slips; record each slip book (first number, last number, stamped by).

## The day before

- Install the app on every phone from the production address: Android Chrome shows an Install button on the sign-in
  screen; on iPhone use Share, then Add to Home Screen.
- Log in once on every phone, choose its device label, and accept persistent storage. The app warns if storage is not
  persistent.
- Log in the two spare phones.
- Run the backup workflow (GitHub, Actions, `backup`) and check that the file decrypts with the data owner's key.

## Morning

- Set the event to `live` (Admin, Settings, or Django admin).
- Every phone logs in and syncs. Check every badge says **Online**.
- Create one test household and void its test handout (Admin).
- Take the encrypted backup.
- Charging point off the generator, plus power banks.

## Phases

| Phase | Typical time | Admin does in the app |
| --- | --- | --- |
| 1 Registration | 10:00 to 10:30 | Event `live`. Desks register. |
| 2 Review | 10:30 to 13:00 | Deacons clear the review list. Print the fallback list PDF when done. |
| 3 Set basket sizes | about 13:00 | Settings: choose the large cut-off with the live preview. Deacons confirm large houses. |
| 4 Lorry and stock | 13:30 | Stock: enter the delivery count with the second signer and the delivery note. Check recipes. |
| 5 Hand over | from 14:00 | Press **Start handout**. Cut-off, recipes and the guest pack lock. Hourly counts from 15:00. |
| 6 Guests | about 16:30 | Guests are served in slip order; the lorry ticks each guest pack. |
| 7 Close | about 17:40 | Watch packs left against people in the pen. The gate closes itself when they meet. |

## Incidents

- **Signal drops:** carry on. The outbox fills and the badge shows "N waiting". It syncs by itself.
- **API down for more than 10 minutes:** switch to the paper list. Before the app is used again, the Admin keys every
  paper tick in on the **Paper catch-up** screen.
- **A bad deploy:** roll back. Vercel: promote the previous deployment. Railway: redeploy the previous deployment.
- **A phone dies:** take a spare phone, log in, and wait for a full sync before handing out. A phone whose copy is over
  2 minutes old shows "copy is N min old" on its handover button.
- **Someone is locked out:** after 5 wrong PINs a login locks for 15 minutes. The Admin can unlock it (Admin, Devices
  and staff).

## Close and after

- Close the gate if it has not closed itself. Set the event to `closed`. Take the encrypted backup.
- Next day: open the Reports tab, download the donor Excel and send it.
- Build the SMS outbox, check it with a dry run, then send it to consenting guests.
- Run `python manage.py purge_guests` on or after each guest's `delete_after` date (default 30 days after the event).
- Scale Railway down.
