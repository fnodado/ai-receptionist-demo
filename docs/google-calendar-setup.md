# Google Calendar setup (tentative booking holds)

When a visitor sends a booking request, the site also creates an **unconfirmed** event on the clinic calendar so staff can confirm or move it. The bot still never says an appointment is confirmed. Free check-up sign-ups do not go to the calendar (Sheet only).

Uses the same service account as [Google Sheets](google-sheets-setup.md). If `GOOGLE_CALENDAR_ID` is not set, holds are silently off.

## Setup

1. In the working Google account, open Google Calendar and create a calendar named **Bayside Dental – Booking requests**.
2. Calendar **Settings and sharing** > **Share with specific people or groups** > **Add people**. Add the service account email (the value of `GOOGLE_SERVICE_ACCOUNT_EMAIL`, same one used for Sheets) with permission **Make changes to events**. Keep the calendar private (do not make it public or share it outside the clinic team): events hold patient names and contact details.
3. Same settings page > **Integrate calendar** > copy the **Calendar ID** (looks like `abc123@group.calendar.google.com`).
4. In Vercel > Project > Settings > Environment Variables, add `GOOGLE_CALENDAR_ID` for **Production** and **Preview**, then **redeploy**.
5. Enable the Google Calendar API for the same Google Cloud project as the service account (APIs & Services > Library > Google Calendar API > Enable).

## What gets created

- Title: `REQUEST (unconfirmed) – <service> – <First L.>`, colour banana, opaque (blocks the slot), no attendees, no invites (`sendUpdates=none`).
- Description: reference, name, phone, email, service, the visitor's own words for the time, notes.
- Time zone `Asia/Manila`. Length depends on the service (`SERVICE_MINUTES` in `src/lib/calendar.ts`, default 30 min).
- Staff: call the patient to confirm, then rename or recolour the event (or move or delete it).

## When no hold is created

The request is still sent to the clinic. A hold is skipped when the model could not work out a specific day and time, or the time is in the past or less than 30 minutes away, on a Sunday, outside hours (Mon-Fri 09:00-18:00, Sat 09:00-15:00), the last start is 1 hour before closing and the visit must end by closing, or it starts during lunch (12:00-13:00). Public holidays are not checked; staff move those.

Logs show only `[calendar] hold created|skipped|failed ref=...` (no names, phones or emails).

## Availability and double-booking

The same calendar is also read, so one patient gets one slot. "Taken" means any non-cancelled, non-"free" (transparent) event on this calendar that overlaps the time, including unconfirmed REQUEST holds and events staff add by hand (all-day events block the whole day). Only start and end times are read; titles and descriptions are never requested or returned.

- `GET /api/availability?date=YYYY-MM-DD` powers the date picker and time slots on the free check-up form (30-minute slots, Asia/Manila; Mon-Fri 09:00-17:00 last start, Sat 09:00-14:00, nothing overlapping 12:00-13:00, at least 30 minutes ahead, up to 60 days out; public holidays are not checked).
- **Free check-up**: the sign-up is saved to the Sheet and also creates a 30-minute hold titled `REQUEST (unconfirmed) – FREE first check-up – <First L.>` (reference, name, mobile, email, note in the description; no attendees). If the slot was taken meanwhile, the API answers 409 `slot_taken` and nothing is saved. A failed hold does not fail the sign-up.
- **Chat booking**: if the requested time is taken, the request is not sent, no hold is created, and the bot asks for another time without saying who has it.
- **Fail open**: if the calendar is not configured or cannot be read, slots within hours show as available, and bookings go through without a hold (log: `[calendar] busy lookup failed reason=...`).
- Needs only the existing `calendar.events` scope (it covers reading). Two requests at the very same moment can still both pass the check; staff resolve that when confirming.
