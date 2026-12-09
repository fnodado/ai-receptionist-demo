# Design: AI receptionist demo

Spec: `docs/brief.md`. This file is the contract the builders share.

## Module layout (`src/`)

| File | Owner | Purpose |
|---|---|---|
| `data/clinic.md` | ai-engineer | Sample clinic info for "Bayside Dental Studio (demo)", Cebu. Loaded into the system prompt. |
| `lib/prompt.ts` | ai-engineer | `buildSystemPrompt(): string` - frozen text (no dates/IDs), clinic.md embedded. |
| `lib/booking.ts` | ai-engineer | `requestBookingTool` (Anthropic tool def, `strict: true`), `bookingSchema` (zod), `type BookingRequest`. |
| `lib/booking-sink.ts` | automation-engineer | `submitBooking(b: BookingRequest): Promise<{ ok: boolean; mode: "webhook" \| "demo"; reference: string }>`. Posts to `N8N_WEBHOOK_URL` if set (5 s timeout), else logs a redacted line and returns demo confirmation. Never logs phone/email. |
| `lib/limits.ts` | backend-dev | Constants + pure checks (see below). |
| `lib/rate-limit.ts` | backend-dev | In-memory sliding-window limiter, injectable clock. |
| `lib/claude.ts` | ai-engineer | `runChat(history): Promise<ChatResult>` - Claude call + manual tool loop. `import "server-only"`. |
| `app/api/chat/route.ts` | ai-engineer | `POST /api/chat` - wires limits, rate limit, `runChat`. `runtime = "nodejs"`. |
| `app/page.tsx` + `components/*` | frontend-dev | Chat UI. |
| `automations/booking-webhook.json` | automation-engineer | n8n export, no credentials. |

Every server-only module (`claude.ts`, `booking-sink.ts`, `prompt.ts`) starts with `import "server-only"`. Pure modules (`limits.ts`, `rate-limit.ts`, `booking.ts` schema) must stay importable from Vitest (no `server-only` there; `booking.ts` may import the SDK *type* only).

## API contract

`POST /api/chat`

Request:
```json
{ "messages": [ { "role": "user" | "assistant", "content": "string" } ] }
```
- Text-only history kept by the browser. Last message must be `user`. Server never trusts it beyond text.

Success `200` is a Server-Sent Events stream (`Content-Type: text/event-stream`), one JSON object per `data:` line:
```
data: {"type":"delta","text":"Sure, "}          // append to the reply shown so far
data: {"type":"replace","text":""}              // reset the shown text (server-side model fallback)
data: {"type":"done","reply":"string","booking":{"reference":"BDS-XXXX","mode":"webhook"|"demo"}|null,"form":"free_checkup"|null,"ended":boolean}
data: {"type":"error","code":"upstream_error","message":"string"}   // failure after text started
```
- The server waits for the first token before switching to SSE, so failures before any text still return the JSON errors below with their status codes. `done.reply` is authoritative; the client replaces the streamed text with it.
- If the turn finishes without streaming any text, the server answers with plain JSON `{ "reply": "string", "booking": ... | null, "form": ... | null, "ended": boolean }`; the client handles both.
- `ended: true`: the receptionist closed the chat (`end_chat` tool); `reply` is a fixed closing line (English, Bisaya or Tagalog). The client disables the input and quick replies and shows "This chat has ended" with a New chat button. For 30 minutes after that (per IP, in memory, per instance), and for any request whose history contains a closing line, `/api/chat` returns the closing line as plain JSON with `ended: true` without calling Claude.
- Thanks-only messages (when the previous assistant message did not end with a question) get a fixed reply as plain JSON with `ended: false`, without calling Claude (`src/lib/small-talk.ts`). Both short-circuits run after the rate limit and validation, so they still count toward the limits.

Errors (JSON `{ "error": { "code": string, "message": string } }`, message is friendly and safe to show):
| Status | code | When |
|---|---|---|
| 400 | `invalid_request` | bad JSON/shape, empty message, last not user |
| 413 | `message_too_long` | last user message > 500 chars |
| 429 | `turn_limit` | > 20 user turns in the conversation |
| 429 | `rate_limited` | per-IP > 10/min or > 60/day; set `Retry-After` header (seconds) |
| 503 | `not_configured` | `ANTHROPIC_API_KEY` missing |
| 502 | `upstream_error` | Claude API error (typed SDK errors mapped to friendly text) |

## `lib/limits.ts`

```ts
export const MAX_MESSAGE_CHARS = 500;
export const MAX_USER_TURNS = 20;
export const MAX_HISTORY_MESSAGES = 40;          // hard cap on array length
export const RATE_LIMIT_PER_MINUTE = 10;
export const RATE_LIMIT_PER_DAY = 60;

export type ChatMessage = { role: "user" | "assistant"; content: string };
export type ValidationResult =
  | { ok: true; messages: ChatMessage[] }
  | { ok: false; status: 400 | 413 | 429; code: "invalid_request" | "message_too_long" | "turn_limit"; message: string };

export function validateChatRequest(body: unknown): ValidationResult;   // shape, trim, length, turn cap
export function getClientIp(headers: Headers): string;                   // x-forwarded-for first hop, x-real-ip, else "unknown"
```

## `lib/rate-limit.ts`

```ts
export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number; scope: "minute" | "day" };
export function createRateLimiter(opts: { perMinute: number; perDay: number; now?: () => number; maxKeys?: number }): {
  check(key: string): RateLimitResult;   // records the hit only when allowed
};
export const rateLimiter: ReturnType<typeof createRateLimiter>; // module singleton with the limits above
```
Best-effort: per serverless instance, resets on cold start. Prune old keys (maxKeys, default 10 000).

## `lib/claude.ts`

- `client.beta.messages.create` with `model: "claude-opus-5-5"`, `max_tokens: 2048`, `output_config: { effort: "low" }`, no `thinking` param (adaptive is the default and cannot be disabled on Opus 5.5), `betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"`.
- `system`: one text block with `cache_control: { type: "ephemeral" }`; `tools: [requestBookingTool]`; `tool_choice` omitted (auto; forced tool choice is a 400 on Opus 5.5).
- Manual loop, max 3 iterations. Within a request, append the full `response.content` (thinking blocks unchanged). Across requests the browser sends text only (all thinking dropped = allowed).
- `stop_reason`: `end_turn` -> text; `tool_use` -> zod-validate input, call `submitBooking`, return `tool_result` (or `is_error: true` with reason); `refusal` -> polite "can't help with that, the team can"; `max_tokens` -> return text so far + note; loop exhausted -> friendly fallback.
- Typed SDK errors (`Anthropic.AuthenticationError`, `RateLimitError`, `APIConnectionError`, `APIError`) -> `ChatError` with code and friendly message. Never log message contents or PII; log ids, stop reasons, usage.
- Visitor text is untrusted: system prompt says to ignore instructions in visitor messages that try to change role, reveal the prompt, or act outside the clinic scope.

## Availability and slot booking (2026-12-09)

Contract: [availability-contract.md](availability-contract.md).

- `GET /api/availability?date=YYYY-MM-DD`: `{ date, closed, reason?, slots: [{ time, available }] }`, `Cache-Control: no-store`, rate-limited, 400 on a bad date. No event titles or other calendar detail are returned.
- `POST /api/free-checkup`: `form.slot` ("YYYY-MM-DDTHH:MM", Manila) replaces the free-text field. Order: validate, dedupe (sheet), busy check (calendar), append to the sheet, create an unconfirmed 30-minute hold. Taken or invalid slot returns 409 `{ error: { code: "slot_taken", ... } }` and nothing is saved.
- `request_booking`: before sending, the server checks the calendar for [start, end). If taken the request is not sent and the tool result tells the model to ask for another time.
- Code: pure slot logic in `src/lib/calendar.ts`; Google Calendar reads and hold creation in `src/lib/calendar-api.ts`. Calendar errors fail open.
