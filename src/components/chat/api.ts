export type ChatRole = "user" | "assistant";
export type ApiMessage = { role: ChatRole; content: string };
export type Booking = { reference: string; mode: "webhook" | "demo" };

export type ChatResult =
  | { ok: true; reply: string; booking: Booking | null; form: "free_checkup" | null; ended: boolean }
  | { ok: false; kind: "api"; status: number; code: string; message: string }
  | { ok: false; kind: "network"; message: string };

/** Called with the full text shown so far each time more of the reply arrives. */
export type OnText = (textSoFar: string) => void;

const NETWORK_MESSAGE = "Couldn't reach the server. Check your connection and try again.";
const GENERIC_MESSAGE = "Something went wrong. Please try again.";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function parseBooking(v: unknown): Booking | null {
  if (!isRecord(v) || typeof v.reference !== "string") return null;
  return { reference: v.reference, mode: v.mode === "webhook" ? "webhook" : "demo" };
}

const parseForm = (v: unknown) => (v === "free_checkup" ? ("free_checkup" as const) : null);

/** `ended`: the receptionist closed this chat; the input stays disabled until "New chat". */
function okResult(data: Record<string, unknown>, reply: string): ChatResult {
  return { ok: true, reply, booking: parseBooking(data.booking), form: parseForm(data.form), ended: data.ended === true };
}

function fromJson(status: number, ok: boolean, data: unknown): ChatResult {
  if (ok && isRecord(data) && typeof data.reply === "string") {
    return okResult(data, data.reply);
  }
  if (isRecord(data) && isRecord(data.error) && typeof data.error.message === "string") {
    const code = typeof data.error.code === "string" ? data.error.code : "unknown";
    return { ok: false, kind: "api", status, code, message: data.error.message };
  }
  return { ok: false, kind: "api", status, code: "bad_response", message: GENERIC_MESSAGE };
}

/**
 * Apply one SSE event to the text so far. Returns the new text, or a final result for done/error events.
 * Exported for tests.
 */
export function applyEvent(text: string, data: unknown): { text: string; result?: ChatResult } {
  if (!isRecord(data)) return { text };
  switch (data.type) {
    case "delta":
      return { text: typeof data.text === "string" ? text + data.text : text };
    case "replace":
      return { text: typeof data.text === "string" ? data.text : text };
    case "done":
      return {
        text,
        result:
          typeof data.reply === "string"
            ? okResult(data, data.reply)
            : { ok: false, kind: "api", status: 200, code: "bad_response", message: GENERIC_MESSAGE },
      };
    case "error": {
      const code = typeof data.code === "string" ? data.code : "upstream_error";
      const message = typeof data.message === "string" ? data.message : GENERIC_MESSAGE;
      return { text, result: { ok: false, kind: "api", status: 200, code, message } };
    }
    default:
      return { text };
  }
}

async function readStream(res: Response, onText: OnText): Promise<ChatResult> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let sep: number;
    while ((sep = buffer.indexOf("\n\n")) !== -1) {
      const frame = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      const line = frame.split("\n").find((l) => l.startsWith("data: "));
      if (!line) continue;
      let data: unknown;
      try {
        data = JSON.parse(line.slice(6));
      } catch {
        continue;
      }
      const next = applyEvent(text, data);
      if (next.result) return next.result;
      if (next.text !== text) {
        text = next.text;
        onText(text);
      }
    }
  }
  // Stream ended without a done event (connection dropped or function timed out).
  return { ok: false, kind: "api", status: 200, code: "upstream_error", message: GENERIC_MESSAGE };
}

/** `extra`: send to another endpoint with extra body fields (the free check-up form). */
export async function sendChat(
  messages: ApiMessage[],
  signal?: AbortSignal,
  onText: OnText = () => {},
  extra?: { endpoint: string; body: Record<string, unknown> },
): Promise<ChatResult> {
  let res: Response;
  try {
    res = await fetch(extra?.endpoint ?? "/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({ ...extra?.body, messages }),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    return { ok: false, kind: "network", message: NETWORK_MESSAGE };
  }

  if (res.ok && res.body && (res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    try {
      return await readStream(res, onText);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") throw err;
      return { ok: false, kind: "network", message: NETWORK_MESSAGE };
    }
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    // Non-JSON body (e.g. platform error page)
    return { ok: false, kind: "api", status: res.status, code: "bad_response", message: GENERIC_MESSAGE };
  }
  return fromJson(res.status, res.ok, data);
}
