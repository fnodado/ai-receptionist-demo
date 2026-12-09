import "server-only";
import { randomInt } from "node:crypto";
import type { BookingRequest } from "@/lib/booking";
import { buildEventBody, planHold } from "@/lib/calendar";
import { googleAccessToken, googleCredsConfigured } from "@/lib/google-auth";

export type CalendarOutcome = "created" | "skipped" | "failed" | "off";
export type BookingResult = {
  ok: boolean;
  mode: "webhook" | "demo";
  reference: string;
  calendar: CalendarOutcome;
};

const CALENDAR_SCOPES = ["https://www.googleapis.com/auth/calendar.events"];
const CALENDAR_TIMEOUT_MS = 8000;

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

/** Tentative, unconfirmed hold on the clinic calendar. Never throws; never logs personal data. */
async function createHold(reference: string, b: BookingRequest): Promise<CalendarOutcome> {
  const calendarId = process.env.GOOGLE_CALENDAR_ID;
  if (!calendarId || !googleCredsConfigured()) return "off";

  const plan = planHold(b, new Date());
  if (!plan.ok) {
    console.info(`[calendar] hold skipped ref=${reference} reason=${plan.reason}`);
    return "skipped";
  }

  try {
    const signal = AbortSignal.timeout(CALENDAR_TIMEOUT_MS);
    const token = await Promise.race([
      googleAccessToken(CALENDAR_SCOPES),
      new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
    ]);
    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?sendUpdates=none`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(buildEventBody(reference, b, plan)),
        signal,
      },
    );
    if (!res.ok) {
      console.error(`[calendar] hold failed ref=${reference} status=${res.status}`);
      return "failed";
    }
    console.info(`[calendar] hold created ref=${reference}`);
    return "created";
  } catch (err) {
    const name = err instanceof Error ? err.name : "unknown";
    console.error(`[calendar] hold failed ref=${reference} error=${name}`);
    return "failed";
  }
}

export async function submitBooking(b: BookingRequest): Promise<BookingResult> {
  const reference = makeReference();
  // Hold only after the request reached the clinic, so a failed request never leaves an orphan
  // event. createHold never rejects, so it cannot fail the booking.
  const sent = await sendRequest(reference, b);
  const calendar = sent.ok ? await createHold(reference, b) : "skipped";
  return { ...sent, calendar };
}

async function sendRequest(
  reference: string,
  b: BookingRequest,
): Promise<Omit<BookingResult, "calendar">> {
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
