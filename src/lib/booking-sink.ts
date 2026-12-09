import "server-only";
import { randomInt } from "node:crypto";
import type { BookingRequest } from "@/lib/booking";

export type BookingResult = { ok: boolean; mode: "webhook" | "demo"; reference: string };

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

export function makeReference(): string {
  let s = "";
  for (let i = 0; i < 6; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return `BDS-${s}`;
}

function isAllowedUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol === "https:") return true;
    return (
      u.protocol === "http:" &&
      (u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]")
    );
  } catch {
    return false;
  }
}

export async function submitBooking(b: BookingRequest): Promise<BookingResult> {
  const reference = makeReference();
  const url = process.env.N8N_WEBHOOK_URL;

  if (!url) {
    console.info(
      `[booking] demo mode ref=${reference} service=${JSON.stringify(b.service)} has_phone=${Boolean(b.phone)} has_email=${Boolean(b.email)}`,
    );
    return { ok: true, mode: "demo", reference };
  }

  if (!isAllowedUrl(url)) {
    console.error(`[booking] webhook failed ref=${reference} reason=invalid_url`);
    return { ok: false, mode: "webhook", reference };
  }

  const headers: Record<string, string> = { "content-type": "application/json" };
  const secret = process.env.N8N_WEBHOOK_SECRET;
  if (secret) headers["x-demo-secret"] = secret;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        reference,
        ...b,
        source: "ai-receptionist-demo",
        submitted_at: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      console.error(`[booking] webhook failed ref=${reference} status=${res.status}`);
      return { ok: false, mode: "webhook", reference };
    }
    return { ok: true, mode: "webhook", reference };
  } catch (err) {
    const name = err instanceof Error ? err.name : "unknown";
    console.error(`[booking] webhook failed ref=${reference} error=${name}`);
    return { ok: false, mode: "webhook", reference };
  }
}
