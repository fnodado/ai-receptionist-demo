# Availability + slot booking contract (2026-12-09)

Business rules (decided by the owner):
- Free check-up form uses a date picker + 30-minute time slots. Taken slots are shown disabled.
- "Taken" = any event on the booking calendar (GOOGLE_CALENDAR_ID) that overlaps the slot, including unconfirmed REQUEST holds and events staff add. One patient per slot.
- A free check-up sign-up now also places an unconfirmed REQUEST hold (30 min) on the calendar, and is still saved to the Sheet.
- Chat bookings (request_booking) refuse a time that is taken: the request is NOT sent, and the bot asks for another time without saying who has it.
- Clinic hours (Asia/Manila): Mon-Fri 09:00-18:00, Sat 09:00-15:00, Sun closed. Last start 1 h before close. Nothing may overlap lunch 12:00-13:00. Start must be > now + 30 min. Bookable up to 60 days ahead. Public holidays are not checked.
- If the calendar is not configured or unreachable: slots within hours are shown as available (fail open for display); on submit the hold is skipped and the request still goes through, as before.

## GET /api/availability?date=YYYY-MM-DD
Rate-limited like the other routes. No PII in the response, ever (no event titles).
200:
```json
{ "date": "2026-12-14", "closed": false, "slots": [ { "time": "09:00", "available": true }, { "time": "09:30", "available": false } ] }
```
- `closed: true` with `"reason": "sunday" | "past" | "too_far"` and `slots: []`.
- Slots: every 30 min from opening to the last start, excluding any slot whose 30 minutes overlap lunch. `available: false` when in the past/too soon or overlapping a calendar event.
- 400 `{ "error": { "code": "invalid_request", "message": "..." } }` for a bad date. 429 as other routes.
- Response header `Cache-Control: no-store`.

## POST /api/free-checkup (changed field)
`form.preferredDatetime` (free text) is replaced by `form.slot`: `"YYYY-MM-DDTHH:MM"` (Manila local, must be one of the slot times above).
- Server re-validates hours and re-checks the calendar. If the slot is now taken or invalid: HTTP 409
  `{ "error": { "code": "slot_taken", "message": "Sorry, that time was just taken. Please pick another time." } }`
  (no streaming, nothing saved). The UI reopens the form with that message, keeps the other fields, clears the chosen slot and reloads slots for that date.
- Other 400 validation errors unchanged.
- The Sheet column "Preferred date/time" stores a readable Manila string, e.g. "Mon 14 Dec 2026, 10:00 AM".
