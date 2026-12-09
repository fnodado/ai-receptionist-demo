import "server-only";

import { manilaInstantMs, type BusyInterval } from "@/lib/calendar";
import { googleAccessToken, googleCredsConfigured } from "@/lib/google-auth";

const CALENDAR_SCOPES = ["https://www.googleapis.com/auth/calendar.events"];
const CALENDAR_TIMEOUT_MS = 8000;
const BASE = "https://www.googleapis.com/calendar/v3/calendars";

/** The booking calendar id when the calendar is fully configured, else null. */
export function calendarId(): string | null {
  const id = process.env.GOOGLE_CALENDAR_ID;
  return id && googleCredsConfigured() ? id : null;
}

async function authorised(): Promise<{ token: string; signal: AbortSignal }> {
  const signal = AbortSignal.timeout(CALENDAR_TIMEOUT_MS);
  const token = await Promise.race([
    googleAccessToken(CALENDAR_SCOPES),
    new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    }),
  ]);
  return { token, signal };
}

type ApiTime = { dateTime?: string; date?: string };
type ApiEvent = { start?: ApiTime; end?: ApiTime; transparency?: string; status?: string };

function toMs(t: ApiTime | undefined): number | null {
  if (!t) return null;
  if (t.dateTime) {
    const ms = Date.parse(t.dateTime);
    return Number.isNaN(ms) ? null : ms;
  }
  if (t.date) {
    // All-day event: a clinic-local calendar day (end date is exclusive).
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t.date);
    return m ? manilaInstantMs(Number(m[1]), Number(m[2]), Number(m[3])) : null;
  }
  return null;
}

/**
 * Busy intervals overlapping [fromMs, toMs) on the booking calendar. Returns null when the calendar is
 * off or could not be read (callers fail open). Never returns titles or other event details.
 */
export async function listBusy(fromMs: number, untilMs: number): Promise<BusyInterval[] | null> {
  const id = calendarId();
  if (!id) return null;
  try {
    const { token, signal } = await authorised();
    const qs = new URLSearchParams({
      timeMin: new Date(fromMs).toISOString(),
      timeMax: new Date(untilMs).toISOString(),
      singleEvents: "true",
      maxResults: "250",
      fields: "items(start,end,transparency,status)",
    });
    const res = await fetch(`${BASE}/${encodeURIComponent(id)}/events?${qs}`, {
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
      signal,
    });
    if (!res.ok) {
      console.error(`[calendar] busy lookup failed reason=status_${res.status}`);
      return null;
    }
    const data = (await res.json()) as { items?: ApiEvent[] };
    const busy: BusyInterval[] = [];
    for (const ev of data.items ?? []) {
      if (ev.status === "cancelled" || ev.transparency === "transparent") continue;
      const startMs = toMs(ev.start);
      const endMs = toMs(ev.end);
      if (startMs === null || endMs === null) continue;
      busy.push({ startMs, endMs });
    }
    return busy;
  } catch (err) {
    const name = err instanceof Error ? err.name : "unknown";
    console.error(`[calendar] busy lookup failed reason=${name}`);
    return null;
  }
}

/** Insert an event (no invites). Never throws; never logs personal data. */
export async function insertHold(reference: string, body: object): Promise<"created" | "failed" | "off"> {
  const id = calendarId();
  if (!id) return "off";
  try {
    const { token, signal } = await authorised();
    const res = await fetch(`${BASE}/${encodeURIComponent(id)}/events?sendUpdates=none`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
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
