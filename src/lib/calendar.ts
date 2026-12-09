// Tentative Google Calendar holds for booking requests. Pure planning/body code lives here
// (no "server-only", Vitest imports it); the network call is in booking-sink.ts.
import type { BookingRequest } from "@/lib/booking";

export const CLINIC_TIME_ZONE = "Asia/Manila";
/** Asia/Manila has no DST: always UTC+8. */
const UTC_OFFSET_MINUTES = 8 * 60;
const DEFAULT_MINUTES = 30;

/** Minutes per service, keyed by SERVICES in booking.ts. */
export const SERVICE_MINUTES: Record<string, number> = {
  "Consultation / check-up": 30,
  "Kids dental visit": 30,
  Cleaning: 45,
  "Fluoride treatment": 30,
  "Tooth-colored filling": 60,
  "Tooth extraction": 60,
  "Wisdom tooth surgery": 90,
  "Root canal treatment": 90,
  "Dental crown": 60,
  "Teeth whitening (in-clinic)": 90,
  "Take-home whitening kit": 30,
  "Braces consultation": 30,
  "Dental X-ray": 15,
  "Dentures consultation": 30,
  "Other / not sure": 30,
};

export function serviceMinutes(service: string): number {
  return Object.hasOwn(SERVICE_MINUTES, service) ? SERVICE_MINUTES[service] : DEFAULT_MINUTES;
}

// Opening hours in minutes since midnight, by weekday (0 = Sunday). Sunday closed.
const HOURS: Record<number, { open: number; close: number } | undefined> = {
  1: { open: 9 * 60, close: 18 * 60 },
  2: { open: 9 * 60, close: 18 * 60 },
  3: { open: 9 * 60, close: 18 * 60 },
  4: { open: 9 * 60, close: 18 * 60 },
  5: { open: 9 * 60, close: 18 * 60 },
  6: { open: 9 * 60, close: 15 * 60 },
};
const LUNCH = { start: 12 * 60, end: 13 * 60 };
const MIN_LEAD_MS = 30 * 60 * 1000;
const LAST_START_BEFORE_CLOSE = 60;

export type HoldSkipReason =
  | "no_start"
  | "malformed"
  | "in_past"
  | "sunday"
  | "outside_hours"
  | "lunch";

export type HoldPlan =
  | { ok: true; start: string; end: string; minutes: number }
  | { ok: false; reason: HoldSkipReason };

const START_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

const pad = (n: number) => String(n).padStart(2, "0");
const localString = (d: Date) =>
  `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00`;

/** Decide whether and when to place a hold. `now` is injected for tests. */
export function planHold(booking: Pick<BookingRequest, "start_local" | "service">, now: Date): HoldPlan {
  const raw = booking.start_local;
  if (raw === null || raw === undefined) return { ok: false, reason: "no_start" };
  const m = START_RE.exec(raw);
  if (!m) return { ok: false, reason: "malformed" };
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  // Clinic wall-clock time held in a UTC Date so getUTC* gives local fields.
  const local = new Date(Date.UTC(y, mo - 1, d, h, mi));
  if (
    local.getUTCFullYear() !== y ||
    local.getUTCMonth() !== mo - 1 ||
    local.getUTCDate() !== d ||
    h > 23 ||
    mi > 59
  ) {
    return { ok: false, reason: "malformed" };
  }

  const instantMs = local.getTime() - UTC_OFFSET_MINUTES * 60_000;
  if (instantMs <= now.getTime() + MIN_LEAD_MS) return { ok: false, reason: "in_past" };

  const hours = HOURS[local.getUTCDay()];
  if (!hours) return { ok: false, reason: "sunday" };

  const startMin = h * 60 + mi;
  const minutes = serviceMinutes(booking.service);
  if (
    startMin < hours.open ||
    startMin > hours.close - LAST_START_BEFORE_CLOSE ||
    startMin + minutes > hours.close
  ) {
    return { ok: false, reason: "outside_hours" };
  }
  // clinic.md: no procedures during lunch, so the hold may not overlap it at all.
  if (startMin < LUNCH.end && startMin + minutes > LUNCH.start) return { ok: false, reason: "lunch" };

  const end = new Date(local.getTime() + minutes * 60_000);
  return { ok: true, start: localString(local), end: localString(end), minutes };
}

/** "Juan Dela Cruz" -> "Juan C." Short and single-line for the calendar title. */
function shortName(full: string): string {
  const parts = full.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (parts.length === 0) return "Visitor";
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0]}.`;
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** Google Calendar event resource. Internal event: no attendees, opaque so it blocks the slot. */
export function buildEventBody(
  reference: string,
  b: BookingRequest,
  plan: Extract<HoldPlan, { ok: true }>,
) {
  const description = [
    `Reference: ${reference}`,
    `Name: ${b.name}`,
    `Phone: ${b.phone ?? "-"}`,
    `Email: ${b.email ?? "-"}`,
    `Service: ${b.service}`,
    `Requested time (visitor's words): ${b.preferred_datetime}`,
    `Notes: ${b.notes ?? "-"}`,
    "",
    "Created by the website chat. Call the patient to confirm, then rename/recolour.",
  ].join("\n");

  return {
    summary: `REQUEST (unconfirmed) – ${oneLine(b.service)} – ${shortName(b.name)}`,
    description,
    start: { dateTime: plan.start, timeZone: CLINIC_TIME_ZONE },
    end: { dateTime: plan.end, timeZone: CLINIC_TIME_ZONE },
    colorId: "5",
    transparency: "opaque",
    reminders: { useDefault: false },
  };
}
