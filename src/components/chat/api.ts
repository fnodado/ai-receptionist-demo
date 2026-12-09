export type ChatRole = "user" | "assistant";
export type ApiMessage = { role: ChatRole; content: string };
export type Booking = { reference: string; mode: "webhook" | "demo" };

export type ChatResult =
  | { ok: true; reply: string; booking: Booking | null }
  | { ok: false; kind: "api"; status: number; code: string; message: string }
  | { ok: false; kind: "network"; message: string };

const NETWORK_MESSAGE = "Couldn't reach the server. Check your connection and try again.";
const GENERIC_MESSAGE = "Something went wrong. Please try again.";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function parseBooking(v: unknown): Booking | null {
  if (!isRecord(v) || typeof v.reference !== "string") return null;
  return { reference: v.reference, mode: v.mode === "webhook" ? "webhook" : "demo" };
}

export async function sendChat(messages: ApiMessage[], signal?: AbortSignal): Promise<ChatResult> {
  let res: Response;
  try {
    res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages }),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    return { ok: false, kind: "network", message: NETWORK_MESSAGE };
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    // Non-JSON body (e.g. platform error page)
    return { ok: false, kind: "api", status: res.status, code: "bad_response", message: GENERIC_MESSAGE };
  }

  if (res.ok && isRecord(data) && typeof data.reply === "string") {
    return { ok: true, reply: data.reply, booking: parseBooking(data.booking) };
  }

  if (isRecord(data) && isRecord(data.error) && typeof data.error.message === "string") {
    const code = typeof data.error.code === "string" ? data.error.code : "unknown";
    return { ok: false, kind: "api", status: res.status, code, message: data.error.message };
  }
  return { ok: false, kind: "api", status: res.status, code: "bad_response", message: GENERIC_MESSAGE };
}
