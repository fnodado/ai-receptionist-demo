# Brief: AI receptionist demo

## Why
Public proof for job applications (OnlineJobs.ph: "AI Solutions Builder" and "AI Builder").
The reviewer must be able to open one link, chat, and see it work. No login.
It shows: a chatbot answering from a business's own documents, an LLM API with error handling,
tool use, an n8n automation, clean code, tests, docs.

## What
A web chat receptionist for a **made-up** clinic in Cebu: "Bayside Dental Studio (demo)".
All data is sample data and labelled as a demo.

1. **Answers from the clinic's info only**: services, prices (PHP), hours, location, FAQs, policies.
   - Lives in `src/data/clinic.md` (or JSON), loaded into the system prompt, prompt-cached.
   - Unknown or medical-advice questions: say it will pass them to the team; never invent prices or diagnoses.
2. **Takes booking requests** with a tool `request_booking` (name, phone or email, service, preferred date/time, notes).
   - `strict: true` schema; validated again server-side with zod.
   - Server sends it to `N8N_WEBHOOK_URL` if set; otherwise logs it and returns a demo confirmation.
   - Replies "request received, the clinic will confirm" (not a confirmed booking).
3. **English and Bisaya**: replies in the language the visitor uses.
4. **Urgent cases** (severe pain, swelling, bleeding, trauma): tell them to call or go to the ER now.

## Pages
- `/`: chat (mobile-first, test at 375px), quick-reply chips (Prices, Book, Hours, Bisaya example),
  a "Demo, sample data" badge, a short "How it works" panel (stack + architecture), GitHub link.

## Technical rules
- Next.js App Router, TypeScript strict, Tailwind.
- Claude API via `@anthropic-ai/sdk`, server-only (`import "server-only"`), route handler `POST /api/chat`.
  - Model `claude-opus-5-5`, `output_config.effort: "low"` (chat), adaptive thinking (default), prompt caching on the system prompt.
  - Server-side refusal fallback (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`).
  - Manual tool loop, max 3 iterations; handle `refusal`, `max_tokens`; typed SDK errors → friendly message.
- `ANTHROPIC_API_KEY` only in Vercel env vars / `.env.local`. Never `NEXT_PUBLIC_`, never committed. `.env.example` with empty values.
- Abuse limits (public demo on a paid key): max message length (~500 chars), max 20 turns per conversation,
  per-IP rate limit (e.g. 10 req/min, 60/day; in-memory best-effort is OK, note its limits in the README).
- n8n: export the workflow JSON (Webhook → Google Sheets append → Gmail/Telegram alert) to `automations/booking-webhook.json`, **no credentials**.
- Tests (Vitest): booking validation, rate limiter, message trimming / turn cap.
- README: live link, screenshot, what it shows, architecture diagram (Mermaid), stack, run locally, env vars, limits, "Built with Claude Code (AI-assisted, reviewed and tested)".

## Done when
- `npm run lint`, `npm test`, `npm run build` pass.
- Runs locally with a key; chat, booking (with and without webhook), Bisaya and refusal paths checked.
- Repo `fnodado/ai-receptionist-demo` is **public** (approved by the user), with no secrets and no `.claude/`, `CLAUDE.md`, `SKILL.md`.
- The user deploys on Vercel and adds `ANTHROPIC_API_KEY` there themselves.
