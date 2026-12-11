import "server-only";
import { randomInt } from "node:crypto";
import { dayRangeMs } from "@/lib/availability-tool";
import type { BookingRequest, Service } from "@/lib/booking";
import { buildEventBody, overlapsBusy, planHold } from "@/lib/calendar";
import { calendarId, insertHold, listBusy } from "@/lib/calendar-api";
import { findDentist, isDentistSlotFree } from "@/lib/schedule";

export type CalendarOutcome = "created" | "skipped" | "failed" | "off";
export type BookingResult = {
  ok: boolean;
  mode: "webhook" | "demo";
  reference: string;
  calendar: CalendarOutcome;
  /** Set when nothing was sent because the requested time is already taken on the calendar. */
  reason?: "slot_taken";
};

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
  if (!calendarId()) return "off";

  const plan = planHold(b, new Date());
  if (!plan.ok) {
    console.info(`[calendar] hold skipped ref=${reference} reason=${plan.reason}`);
    return "skipped";
  }
  return insertHold(reference, buildEventBody(reference, b, plan));
}

export async function submitBooking(b: BookingRequest): Promise<BookingResult> {
  const reference = makeReference();
  // Dentist-aware check: duty hours, the clinic's own appointments and calendar holds for that dentist.
  const dentist = findDentist(b.dentist);
  if (dentist && b.start_local) {
    const range = dayRangeMs(b.start_local.slice(0, 10));
    const events = range ? ((await listBusy(range.fromMs, range.untilMs)) ?? []) : [];
    const free = isDentistSlotFree(
      { start_local: b.start_local, service: b.service as Service, dentist: dentist.name, checkupFirst: b.checkup_first ?? false },
      events,
      new Date(),
    );
    if (!free) {
      console.info(`[booking] slot taken ref=${reference} dentist_check=1`);
      return { ok: false, mode: process.env.N8N_WEBHOOK_URL ? "webhook" : "demo", reference, calendar: "skipped", reason: "slot_taken" };
    }
  } else if (calendarId()) {
    // A taken time is refused before anything is sent. A failed lookup fails open (null).
    const plan = planHold(b, new Date());
    if (plan.ok) {
      const startMs = Date.parse(`${plan.start}+08:00`);
      const endMs = Date.parse(`${plan.end}+08:00`);
      const busy = await listBusy(startMs, endMs);
      if (busy && overlapsBusy(startMs, endMs, busy)) {
        console.info(`[booking] slot taken ref=${reference}`);
        return { ok: false, mode: process.env.N8N_WEBHOOK_URL ? "webhook" : "demo", reference, calendar: "skipped", reason: "slot_taken" };
      }
    }
  }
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
