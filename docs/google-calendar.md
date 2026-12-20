# Your Google Calendar, kept in step with your bookings

Settings → Bookings → **Google Calendar** puts every workshop date on a Google Calendar of the business's own, one event per date, and keeps it up to date: places taken, places left, shared rooms, private dates, and dates moved or cancelled.

## Setting it up

Google lets an app write to a calendar through a **service account**: a robot Google user that belongs to the business. A business that had one for an earlier booking app can use the same one again.

1. In Google Cloud, open **IAM & Admin → Service Accounts**. Make a service account, or pick the existing one. The project needs the **Google Calendar API** switched on (APIs & Services → Library).
2. Copy the service account's email address (it ends in `iam.gserviceaccount.com`). In Google Calendar, open the calendar's **Settings and sharing**, add that address under **Share with specific people** and choose **Make changes to events**.
3. On the service account, open **Keys → Add key → Create new key → JSON**. A file downloads.
4. Under **Connections**, connect **Google Calendar**: paste everything in that file, and the calendar's id (Settings and sharing → Integrate calendar → Calendar ID). The connection reads the calendar once to check the robot may add events, and says plainly what to share if it can't. The file can then be deleted.

The key is kept in Vault like every other token (`getGoogleCalendarAccess`, `lib/google-calendar/access.ts`) and is never shown again. What anyone on the team can see is the calendar's name and the robot's address, so they know who the calendar is shared with.

## What happens

- About every fifteen minutes (`claim_calendar_syncs`), and within a minute or two after a manager presses **Sync now** (`request_calendar_sync`), the worker reads the dates from a day ago to six months ahead (`calendar_sessions`, places counted by the same rules as every other page) and works out what the calendar should say (`lib/google-calendar/events.ts`, pure).
- A date's event has the date's own id, so it can never be made twice. Only what changed is written: what each event said last time is kept as a fingerprint (`booking_calendar_events`). Every event is written again once a day in case someone changed it by hand; changes made on the calendar are replaced.
- Events for cancelled or removed dates are taken off. Only events with a date's id are ever changed: everything else on the calendar is left alone. An event that already has a date's id (one an earlier booking app made, when the dates came across with their ids) is taken over and kept up to date rather than copied.
- Nobody is invited and Google sends no emails (`sendUpdates=none`).
- What went wrong last time is written down in plain words (`booking_calendar_runs`, `finish_calendar_sync`) and shown on the settings page; it never stops the worker.

All Google Calendar HTTP goes through `lib/google-calendar/client.ts` (plain fetch; reads tried again, writes not: the next run repairs anything half done).

## Bills on your calendar (Stock)

The same connection can also keep your open supplier bills on a calendar of
their own (Settings → Stock → Bills on your calendar, owners and admins):

1. Make a calendar for bills in Google Calendar (or use one you have) and
   share it with your service account's address, choosing "Make changes to
   events".
2. Paste that calendar's id (Settings and sharing → Integrate calendar) into
   the setting and save.

About once an hour there is one all-day event per supplier for each day a
payment is due (a weekend due date goes on the Friday before), titled like
"Yarn Co. due - $1,922.87", with the invoices in the description. When a bill
is paid, its event comes off if the day is still to come, or is retitled
"✓ Paid · …" if it has passed, and then left alone. Only events we made are
ever changed. Emptying the setting stops it; naming another calendar starts
afresh there and leaves the earlier calendar's events as they are.
