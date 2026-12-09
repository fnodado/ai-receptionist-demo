# AI receptionist demo · Bayside Dental Studio

A web chat receptionist for a **made-up** dental clinic in Cebu. It answers questions from the clinic's own info, takes booking requests through a Claude tool call, and hands them to an n8n workflow (Google Sheets + Telegram alert). English and Bisaya.

> **Demo, sample data.** The clinic, prices, contacts and address are fictional. Don't enter real medical or personal details.

**Live:** https://bayside-dental-studio.vercel.app (best on a phone: scan the QR code)

<img src="docs/qr-code.png" alt="QR code to the live site" width="160">

<!-- Screenshot: add docs/screenshot.png after deploy -->

## What it shows

- **Answers from the business's own data**: services, PHP prices, hours, location, FAQs and policies live in [`src/data/clinic.md`](src/data/clinic.md) and go into a prompt-cached system prompt. Unknown or medical-advice questions are passed to the team; it never invents prices or diagnoses.
- **Tool use**: a `request_booking` tool (`strict: true`) collects name, phone or email, service, preferred time and notes. The server validates it again with zod before anything is sent. When the clinic calendar is connected, a time that is already taken is refused (the bot asks for another time), and the free check-up form offers only open 30-minute slots via `GET /api/availability`.
- **Automation**: bookings go to an n8n webhook ([`automations/booking-webhook.json`](automations/booking-webhook.json)) that appends a Google Sheets row and sends a Telegram alert. Without a webhook the app runs in demo mode.
- **Safety**: urgent symptoms (severe pain, swelling, bleeding, trauma) get "call the clinic or go to the ER now"; visitor text is treated as untrusted (prompt-injection rules in the system prompt, server-side validation, no HTML rendering of model output); server-side refusal fallback.
- **LLM API error handling**: typed SDK errors map to friendly messages; `refusal` and `max_tokens` stop reasons are handled; the tool loop is capped at 3 model calls per message.
- **Abuse limits** for a public demo on a paid key (see [Limits](#limits)).
- **Tests and evals**: Vitest unit tests; a manual eval set in [`evals/chat-evals.md`](evals/chat-evals.md).

## Architecture

```mermaid
flowchart LR
  U[Visitor browser<br/>chat UI] -->|POST /api/chat<br/>text history| R[Next.js route handler]
  R --> L{Limits<br/>rate limit · 500 chars · 20 turns}
  L -->|ok| C[Claude API<br/>claude-opus-5-5, effort low<br/>cached system prompt + clinic.md]
  C -->|tool_use: request_booking| V[zod validation]
  V --> S{N8N_WEBHOOK_URL set?}
  S -->|yes| N[n8n webhook] --> G[Google Sheets row] --> T[Telegram alert]
  S -->|no| D[Demo mode<br/>redacted log + reference]
  V -->|tool_result| C
  C -->|reply + booking ref| R --> U
```

## Stack

- Next.js 16 App Router, TypeScript (strict), Tailwind CSS
- Claude API via `@anthropic-ai/sdk` (server-only): `claude-opus-5-5`, `output_config.effort: "low"`, adaptive thinking (default), prompt caching on the system prompt, server-side refusal fallback (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`), manual tool loop
- zod for server-side validation
- n8n: Webhook → Google Sheets → Telegram
- Vitest

## Project layout

| Path | What |
|---|---|
| `src/app/page.tsx`, `src/components/` | Chat UI (mobile-first) |
| `src/app/api/chat/route.ts` | `POST /api/chat`: limits, rate limit, Claude call |
| `src/lib/claude.ts` | Claude request, tool loop, error mapping |
| `src/lib/prompt.ts`, `src/data/clinic.md` | System prompt and clinic data |
| `src/lib/booking.ts` | `request_booking` tool definition and zod schema |
| `src/lib/booking-sink.ts` | Sends bookings to n8n or demo mode |
| `src/lib/limits.ts`, `src/lib/rate-limit.ts` | Abuse limits |
| `automations/` | n8n workflow export (no credentials) and setup notes |
| `prompts/`, `evals/` | Prompt notes and eval cases |
| `docs/` | Brief and design contract |

## Run locally

Requires Node 20+.

```bash
npm install
cp .env.example .env.local   # then add your ANTHROPIC_API_KEY to .env.local
npm run dev                  # http://localhost:3000
```

Checks:

```bash
npm run lint
npm test
npm run build
```

## Environment variables

All server-side only (never `NEXT_PUBLIC_`). Set them in `.env.local` locally and in Vercel project settings for deploys.

| Variable | Required | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | yes | Claude API key. Without it `/api/chat` returns 503. |
| `N8N_WEBHOOK_URL` | no | n8n webhook for bookings (https; http only for localhost). Unset = demo mode. |
| `N8N_WEBHOOK_SECRET` | no | Sent as `x-demo-secret`; must match `BOOKING_WEBHOOK_SECRET` in n8n. |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | no | Service account that writes free check-up sign-ups to Google Sheets. See [docs/google-sheets-setup.md](docs/google-sheets-setup.md). |
| `GOOGLE_PRIVATE_KEY` | no | That service account's private key. Server-only. |
| `LEADS_SHEET_ID` | no | The Sheet ID. Without these three, sign-ups are kept in memory only. |
| `GOOGLE_CALENDAR_ID` | no | Clinic calendar for tentative (unconfirmed) booking holds. Needs the two Google vars above. Unset = no calendar holds. See [docs/google-calendar-setup.md](docs/google-calendar-setup.md). |

n8n setup: [`automations/README.md`](automations/README.md).

## Limits

The demo runs on a paid API key, so `/api/chat` enforces:

| Limit | Value |
|---|---|
| Message length | 500 characters (413) |
| Conversation length | 20 visitor messages (429, "New chat" to restart) |
| Per-IP rate limit | 10 requests/minute and 60/day (429 with `Retry-After`) |
| Tool loop | 3 model calls and 1 booking per message |

The rate limiter is **in-memory and best-effort**: each serverless instance keeps its own counters, which reset on cold start, so the effective limit across instances can be higher. The client IP comes from the first `x-forwarded-for` entry, which Vercel sets itself; behind another proxy it could be spoofed. The browser keeps the text history, so a client could send made-up assistant turns: they are capped (strict role order, 1,500 chars each) and bookings are always re-validated server-side. For production, use a shared store (e.g. Upstash Redis or a Vercel Firewall rate-limit rule), keep history server-side, and set a spend limit on the API key, as this demo does.

## Privacy

Booking requests contain personal data (name, phone or email). The app asks for consent before sending, keeps the fields to the minimum, and never logs message text or contact details. In demo mode nothing is stored. The n8n sheet should be access-restricted with a short retention period (see `automations/README.md`).

## Built with

Built with Claude Code (AI-assisted, reviewed and tested).
