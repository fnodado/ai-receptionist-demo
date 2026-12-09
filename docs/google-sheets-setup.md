# Free check-up leads: Google Sheets setup

Free check-up sign-ups are saved to a Google Sheet in the working Google account (francisdahryljava@gmail.com).
Without these settings the app still works, but sign-ups are kept in memory only (lost on restart).

## 1. The Sheet

1. In Google Drive (signed in as the working account), create a Google Sheet, for example
   "Bayside Dental Studio - New patients (free check-up)".
2. Put this header row in row 1 of the **first tab** (the app always writes to the first tab):

   ```
   Received (Manila) | Reference | Full name | Mobile | Email | Preferred date/time | Note | Privacy consent | Marketing opt-in | Same name as earlier row | Source | Status
   ```

3. Optional for staff: select column L (Status) > Data > Data validation > Dropdown with
   `New, Contacted, Booked, No-show, Not eligible`.
4. Copy the Sheet ID from the URL: `https://docs.google.com/spreadsheets/d/<SHEET_ID>/edit`.

## 2. Service account (about 10 minutes)

1. Go to https://console.cloud.google.com, signed in as the working account. Create a project (e.g. `bayside-receptionist`).
2. APIs & Services > Library > enable **Google Sheets API**.
3. IAM & Admin > Service accounts > Create service account (e.g. `sheets-writer`). No roles needed.
4. Open it > Keys > Add key > Create new key > JSON. Keep the file private; never commit it or paste it in chat.
5. Share the Sheet (Share button) with the service account's email (`...@...iam.gserviceaccount.com`) as **Editor**.
   Untick "Notify people".

## 3. Environment variables (Vercel and `.env.local`)

| Name | Value |
|---|---|
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | `client_email` from the JSON key |
| `GOOGLE_PRIVATE_KEY` | `private_key` from the JSON key, pasted as-is (the `\n` sequences are fine) |
| `LEADS_SHEET_ID` | the Sheet ID from step 1 |

In Vercel: Project > Settings > Environment Variables, add all three for Production and Preview, then redeploy.
Never prefix them with `NEXT_PUBLIC_`.

## Rules the app applies

- A free check-up is **already claimed** if an earlier row has the same mobile number (any format, e.g. `+63 917...`
  and `0917...` match) **or** the same email (case-insensitive). The visitor gets a candid, kind reply and an offer of
  a regular check-up. Which detail matched is never shown.
- A **same name only** match does not block (names are shared); the row is saved with "Yes - check" in
  "Same name as earlier row" for staff to review.
- Values are written as plain text (`RAW`), so nothing a visitor types can run as a formula.
- Privacy consent is required and stored as `Yes (v1, <time>)`; marketing opt-in is optional.
- No contact details are written to server logs (only the reference and outcome).

## Preferred date/time column

The form now uses a date picker and 30-minute slots. The column holds a readable clinic-time string such as `Mon 14 Dec 2026, 10:00 AM`. Each sign-up also creates an unconfirmed hold on the booking calendar (see [google-calendar-setup.md](google-calendar-setup.md)); a taken slot is rejected before anything is saved.
