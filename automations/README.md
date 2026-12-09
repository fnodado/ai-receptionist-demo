# n8n booking webhook

`booking-webhook.json` receives bookings from the app, appends a row to Google Sheets, sends a Telegram alert, and replies `{ "ok": true, "reference": "BDS-XXXXXX" }`. It is exported inactive and with no credential ids.

## Flow
Webhook (POST `bayside-demo-booking`) -> Check Secret (`x-demo-secret` vs `$env.BOOKING_WEBHOOK_SECRET`; mismatch -> 401) -> Normalize Fields (adds `received_at`, Asia/Manila) -> Append Booking Row -> Telegram alert -> Respond 200.
If the sheet append fails: Telegram failure alert -> Respond 500 `{ "ok": false, "error": "save_failed" }`. The app then tells the visitor the team will follow up.

## Import
1. n8n: Workflows -> Import from file -> `automations/booking-webhook.json`.
2. Create credentials (names are referenced by the export; re-select them on the nodes if n8n does not match):
   - `Bayside Demo Google Sheets` (Google Sheets OAuth2)
   - `Bayside Demo Telegram Bot` (Telegram API, token from BotFather)
3. Replace `REPLACE_WITH_SHEET_ID` (Append Booking Row) and `REPLACE_WITH_TELEGRAM_CHAT_ID` (both Telegram nodes).
4. Create a sheet tab named `Bookings` with header row: `reference, received_at, name, phone, email, service, preferred_datetime, notes, source`.
5. Set the n8n env var `BOOKING_WEBHOOK_SECRET` to a long random value (self-hosted: environment of the n8n process). Newer n8n versions block `$env` in nodes by default (`N8N_BLOCK_ENV_ACCESS_IN_NODE`); if the secret check errors, either set `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` or (recommended on n8n Cloud) swap the IF for Header Auth on the Webhook node.
6. Test with the Test URL and the curl below. Activate only when you are ready for live use.

## Point the app at it
In `.env.local` / Vercel env vars (server-side only, never `NEXT_PUBLIC_`):
```
N8N_WEBHOOK_URL=https://<your-n8n-host>/webhook/bayside-demo-booking
N8N_WEBHOOK_SECRET=<same value as BOOKING_WEBHOOK_SECRET>
```
Use the `/webhook-test/...` URL while testing. If `N8N_WEBHOOK_URL` is unset the app runs in demo mode and nothing is sent. The URL must be https (http only for localhost).

## Payload (fake data)
```bash
curl -X POST "$N8N_WEBHOOK_URL" \
  -H "content-type: application/json" \
  -H "x-demo-secret: $N8N_WEBHOOK_SECRET" \
  -d '{"reference":"BDS-A1B2C3","name":"Juan Dela Cruz","phone":"0917 000 0000","email":"juan@example.com","service":"Teeth cleaning","preferred_datetime":"Sat 10am","notes":null,"source":"ai-receptionist-demo","submitted_at":"2026-01-01T02:00:00.000Z"}'
```

## Privacy
The sheet stores personal data (name, phone, email). Restrict sharing to the people who need it, use test data only for the public demo, and delete rows after a short retention period (e.g. 30 days). Telegram alerts contain only reference, service and preferred time. Treat this as covered by the PH Data Privacy Act 2012: collect consent in the chat, keep the minimum.
