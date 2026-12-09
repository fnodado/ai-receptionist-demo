// Pure module (no server-only): importable from Vitest.

export const MAX_MESSAGE_CHARS = 500;
export const MAX_USER_TURNS = 20;
export const MAX_HISTORY_MESSAGES = 40; // hard cap on array length
export const MAX_ASSISTANT_CHARS = 1500;
export const RATE_LIMIT_PER_MINUTE = 10;
export const RATE_LIMIT_PER_DAY = 60;

export type ChatMessage = { role: "user" | "assistant"; content: string };
export type ValidationResult =
  | { ok: true; messages: ChatMessage[] }
  | {
      ok: false;
      status: 400 | 413 | 429;
      code: "invalid_request" | "message_too_long" | "turn_limit";
      message: string;
    };

const invalid = (message = "Sorry, that request looked invalid. Please try again."): ValidationResult => ({
  ok: false,
  status: 400,
  code: "invalid_request",
  message,
});

const tooLong = (): ValidationResult => ({
  ok: false,
  status: 413,
  code: "message_too_long",
  message: `Please keep messages under ${MAX_MESSAGE_CHARS} characters.`,
});

const turnLimit = (): ValidationResult => ({
  ok: false,
  status: 429,
  code: "turn_limit",
  message: `This chat has reached its limit of ${MAX_USER_TURNS} messages. Tap 'New chat' to start over.`,
});

export function validateChatRequest(body: unknown): ValidationResult {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return invalid();
  const raw = (body as { messages?: unknown }).messages;
  if (!Array.isArray(raw) || raw.length < 1) return invalid();

  // Turn cap first: with strict alternation, 21 user turns means 41 messages,
  // which would otherwise trip the array-length cap and hide the friendly turn_limit.
  const userCount = raw.filter(
    (m) => typeof m === "object" && m !== null && (m as { role?: unknown }).role === "user",
  ).length;
  if (userCount > MAX_USER_TURNS) return turnLimit();
  if (raw.length > MAX_HISTORY_MESSAGES) return invalid();

  const messages: ChatMessage[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) return invalid();
    const { role, content } = item as { role?: unknown; content?: unknown };
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") return invalid();
    const trimmed = content.trim();
    if (trimmed.length === 0) return invalid();
    messages.push({ role, content: trimmed });
  }

  if (messages[0].role !== "user" || messages[messages.length - 1].role !== "user") return invalid();
  for (let i = 1; i < messages.length; i++) {
    if (messages[i].role === messages[i - 1].role) return invalid();
  }

  for (const m of messages) {
    if (m.role === "user" && m.content.length > MAX_MESSAGE_CHARS) return tooLong();
    if (m.role === "assistant" && m.content.length > MAX_ASSISTANT_CHARS) return invalid();
  }

  return { ok: true, messages };
}

// On Vercel, x-forwarded-for is set by the platform (client-supplied values are
// overwritten), so the first hop is trustworthy there. Elsewhere it is spoofable.
export function getClientIp(headers: Headers): string {
  const xff = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (xff) return xff;
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real;
  return "unknown";
}
