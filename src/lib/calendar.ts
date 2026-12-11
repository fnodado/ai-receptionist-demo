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
  "Periapical X-ray": 15,
  "Panoramic X-ray": 15,
  "Cephalometric X-ray": 15,
  "CBCT 3D X-ray": 15,
  Cleaning: 45,
  "Deep cleaning": 60,
  "Kids check-up and cleaning": 30,
  "Fluoride varnish": 15,
  "Pit and fissure sealant": 30,
  "Ceramic filling (inlay/onlay)": 90,
  "Simple extraction": 30,
  "Surgical extraction": 60,
  "Wisdom tooth removal": 90,
  "Root canal treatment": 90,
  "Dental implant": 60,
  "Metal braces": 90,
  "Self-ligating braces": 90,
  Invisalign: 30,
  "Braces adjustment": 30,
  "Bracket repair": 30,
  Retainers: 30,
  "Teeth whitening (in-office)": 60,
  "Dental crown": 60,
  Dentures: 30,
  "TMJ consultation": 45,
  "TMJ splint therapy": 30,
  "Other / not sure": 30,
};

export function serviceMinutes(service: string): number {
  return Object.hasOwn(SERVICE_MINUTES, service) ? SERVICE_MINUTES[service] : DEFAULT_MINUTES;
}

// Opening hours in minutes since midnight, by weekday (0 = Sunday). Open every day.
const HOURS: Record<number, { open: number; close: number } | undefined> = {
  0: { open: 9 * 60, close: 16 * 60 },
  1: { open: 9 * 60, close: 18 * 60 },
  2: { open: 9 * 60, close: 18 * 60 },
  3: { open: 9 * 60, close: 18 * 60 },
  4: { open: 9 * 60, close: 18 * 60 },
  5: { open: 9 * 60, close: 18 * 60 },
  6: { open: 9 * 60, close: 18 * 60 },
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
export function planHold(
  booking: Pick<BookingRequest, "start_local" | "service"> & { checkup_first?: boolean },
  now: Date,
): HoldPlan {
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
  // A first-time patient's 30-minute check-up comes right before the procedure, in the same hold.
  const minutes = serviceMinutes(booking.service) + (booking.checkup_first ? 30 : 0);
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
    `Service: ${b.checkup_first ? `Check-up (500 PHP), then ${b.service}` : b.service}`,
    `Dentist: ${b.dentist ?? "-"}`,
    `Requested time (visitor's words): ${b.preferred_datetime}`,
    `Notes: ${b.notes ?? "-"}`,
    "",
    "Created by the website chat. Call the patient to confirm, then rename/recolour.",
  ].join("\n");

  return {
    summary: [
      "REQUEST (unconfirmed)",
      ...(b.dentist ? [oneLine(b.dentist)] : []),
      `${b.checkup_first ? "Check-up + " : ""}${oneLine(b.service)}`,
      shortName(b.name),
    ].join(" – "),
    description,
    start: { dateTime: plan.start, timeZone: CLINIC_TIME_ZONE },
    end: { dateTime: plan.end, timeZone: CLINIC_TIME_ZONE },
    colorId: "5",
    transparency: "opaque",
    reminders: { useDefault: false },
  };
}

// ---------------------------------------------------------------------------------------------
// Availability: slot grid, busy-interval overlap and readable labels. Pure (no network).
// ---------------------------------------------------------------------------------------------

export const SLOT_MINUTES = 30;
export const MAX_DAYS_AHEAD = 60;
const CHECKUP_SERVICE = "Consultation / check-up";
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const SLOT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const DAY_MS = 86_400_000;

/** A busy interval in epoch milliseconds, [startMs, endMs). */
export type BusyInterval = { startMs: number; endMs: number };

export type DaySlot = { time: string; available: boolean };
export type DayAvailability =
  | { date: string; closed: true; reason: "sunday" | "past" | "too_far"; slots: [] }
  | { date: string; closed: false; slots: DaySlot[] };

/** Epoch ms of a clinic wall-clock time (Manila, UTC+8). */
export function manilaInstantMs(y: number, mo: number, d: number, h = 0, mi = 0): number {
  return Date.UTC(y, mo - 1, d, h, mi) - UTC_OFFSET_MINUTES * 60_000;
}

/** Parse "YYYY-MM-DD"; null if not a real calendar date. */
export function parseDateOnly(raw: string): { y: number; mo: number; d: number } | null {
  const m = DATE_RE.exec(raw);
  if (!m) return null;
  const [y, mo, d] = m.slice(1).map(Number);
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return { y, mo, d };
}

/** Does [aStart, aEnd) overlap any busy interval? Touching edges are not a conflict. */
export function overlapsBusy(aStart: number, aEnd: number, busy: BusyInterval[]): boolean {
  return busy.some((b) => b.startMs < aEnd && b.endMs > aStart);
}

/** Today's date in Manila as a UTC-midnight epoch of that calendar day. */
function manilaToday(now: Date): number {
  const local = new Date(now.getTime() + UTC_OFFSET_MINUTES * 60_000);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
}

/**
 * Slot grid for one clinic day. `busy` null means the calendar could not be read (fail open: every
 * in-hours slot that is not in the past is available).
 */
export function computeDayAvailability(date: string, busy: BusyInterval[] | null, now: Date): DayAvailability | null {
  const p = parseDateOnly(date);
  if (!p) return null;
  const dayUtc = Date.UTC(p.y, p.mo - 1, p.d);
  const today = manilaToday(now);
  if (dayUtc < today) return { date, closed: true, reason: "past", slots: [] };
  if (dayUtc > today + MAX_DAYS_AHEAD * DAY_MS) return { date, closed: true, reason: "too_far", slots: [] };
  const hours = HOURS[new Date(dayUtc).getUTCDay()];
  if (!hours) return { date, closed: true, reason: "sunday", slots: [] };

  const slots: DaySlot[] = [];
  for (let start = hours.open; start <= hours.close - LAST_START_BEFORE_CLOSE; start += SLOT_MINUTES) {
    const end = start + SLOT_MINUTES;
    if (start < LUNCH.end && end > LUNCH.start) continue;
    const startMs = manilaInstantMs(p.y, p.mo, p.d, 0, start);
    const endMs = startMs + SLOT_MINUTES * 60_000;
    const tooSoon = startMs <= now.getTime() + MIN_LEAD_MS;
    const taken = busy !== null && overlapsBusy(startMs, endMs, busy);
    slots.push({ time: `${pad(Math.floor(start / 60))}:${pad(start % 60)}`, available: !tooSoon && !taken });
  }
  return { date, closed: false, slots };
}

/** True when `slot` ("YYYY-MM-DDTHH:MM", Manila) is on the 30-minute grid and bookable by hours/lunch/lead/horizon. */
export function isValidSlot(slot: string, now: Date): boolean {
  if (!SLOT_RE.test(slot)) return false;
  const mi = Number(slot.slice(14, 16));
  if (mi % SLOT_MINUTES !== 0) return false;
  const day = parseDateOnly(slot.slice(0, 10));
  if (!day) return false;
  if (Date.UTC(day.y, day.mo - 1, day.d) > manilaToday(now) + MAX_DAYS_AHEAD * DAY_MS) return false;
  return planHold({ start_local: slot, service: CHECKUP_SERVICE }, now).ok;
}

/** Instant range [startMs, endMs) of a slot. Caller must have validated it. */
export function slotRangeMs(slot: string): { startMs: number; endMs: number } {
  const [y, mo, d, h, mi] = [slot.slice(0, 4), slot.slice(5, 7), slot.slice(8, 10), slot.slice(11, 13), slot.slice(14, 16)].map(Number);
  const startMs = manilaInstantMs(y, mo, d, h, mi);
  return { startMs, endMs: startMs + SLOT_MINUTES * 60_000 };
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-14T10:00" -> "Mon 14 Dec 2026, 10:00 AM" */
export function formatSlotReadable(slot: string): string {
  const [y, mo, d, h, mi] = [slot.slice(0, 4), slot.slice(5, 7), slot.slice(8, 10), slot.slice(11, 13), slot.slice(14, 16)].map(Number);
  const wd = WEEKDAYS[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()];
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${wd} ${d} ${MONTHS[mo - 1]} ${y}, ${pad(h12)}:${pad(mi)} ${h < 12 ? "AM" : "PM"}`;
}

/** Event for a free check-up sign-up: opaque 30-minute request hold, no attendees. */
export function buildCheckupEventBody(
  reference: string,
  f: { fullName: string; mobile: string; email: string; note: string },
  slot: string,
) {
  const plan = planHold({ start_local: slot, service: CHECKUP_SERVICE }, new Date(0));
  // planHold with epoch 0 never fails on lead time; hours were validated by the caller.
  if (!plan.ok) throw new Error(`invalid_slot_${plan.reason}`);
  const description = [
    `Reference: ${reference}`,
    `Name: ${f.fullName}`,
    `Mobile: ${f.mobile}`,
    `Email: ${f.email}`,
    `Note: ${f.note || "-"}`,
    "",
    "Free first check-up sign-up from the website chat. Call to confirm.",
  ].join("\n");
  return {
    summary: `REQUEST (unconfirmed) – FREE first check-up – ${shortName(f.fullName)}`,
    description,
    start: { dateTime: plan.start, timeZone: CLINIC_TIME_ZONE },
    end: { dateTime: plan.end, timeZone: CLINIC_TIME_ZONE },
    colorId: "5",
    transparency: "opaque",
    reminders: { useDefault: false },
  };
}
