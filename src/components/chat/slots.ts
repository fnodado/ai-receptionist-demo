// Client-side helpers for the free check-up date + time-slot picker. Contract: docs/availability-contract.md.

export type Slot = { time: string; available: boolean };
export type ClosedReason = "sunday" | "past" | "too_far";

export type Availability =
  | { kind: "open"; slots: Slot[] }
  | { kind: "closed"; reason: ClosedReason }
  | { kind: "error"; message: string };

export const MAX_DAYS_AHEAD = 60;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Today's date in Asia/Manila as YYYY-MM-DD (en-CA formats as ISO). */
export function manilaToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function dateBounds(now: Date = new Date()): { min: string; max: string } {
  const min = manilaToday(now);
  return { min, max: addDays(min, MAX_DAYS_AHEAD) };
}

/** Out-of-range check done before calling the API (typed dates can bypass the input's min/max). */
export function localClosedReason(date: string, bounds: { min: string; max: string }): ClosedReason | null {
  if (date < bounds.min) return "past";
  if (date > bounds.max) return "too_far";
  return null;
}

/** "10:00" -> "10:00 AM", "13:30" -> "1:30 PM". */
export function formatSlotTime(time: string): string {
  const [h, m] = time.split(":").map(Number);
  const suffix = h >= 12 ? "PM" : "AM";
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${suffix}`;
}

export function closedMessage(reason: ClosedReason): string {
  switch (reason) {
    case "sunday":
      return "We're closed on Sundays — please pick another day.";
    case "past":
      return "That day has already passed — please pick another day.";
    case "too_far":
      return `We only book up to ${MAX_DAYS_AHEAD} days ahead — please pick an earlier day.`;
  }
}

/** "2026-12-14" -> "Mon, Dec 14" (the date is a clinic calendar date; format it in UTC so it never shifts). */
export function formatSlotDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

export const NO_SLOTS_MESSAGE = "No open times left that day — try another day.";
export const LOAD_ERROR_MESSAGE = "Couldn't load times.";

export const slotValue = (date: string, time: string) => `${date}T${time}`;
export const slotDate = (slot: string) => (DATE_RE.test(slot.slice(0, 10)) ? slot.slice(0, 10) : "");
export const slotTime = (slot: string) => slot.slice(11, 16);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function parseSlots(v: unknown): Slot[] | null {
  if (!Array.isArray(v)) return null;
  const out: Slot[] = [];
  for (const s of v) {
    if (!isRecord(s) || typeof s.time !== "string" || typeof s.available !== "boolean") return null;
    out.push({ time: s.time, available: s.available });
  }
  return out;
}

/** GET /api/availability?date=… . Rethrows AbortError so callers can ignore stale requests. */
export async function fetchAvailability(date: string, signal?: AbortSignal): Promise<Availability> {
  const error: Availability = { kind: "error", message: LOAD_ERROR_MESSAGE };
  let res: Response;
  try {
    res = await fetch(`/api/availability?date=${encodeURIComponent(date)}`, { signal, cache: "no-store" });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    return error;
  }
  if (!res.ok) return error;
  let data: unknown;
  try {
    data = await res.json();
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    return error;
  }
  if (!isRecord(data)) return error;
  if (data.closed === true) {
    const reason: ClosedReason = data.reason === "past" || data.reason === "too_far" ? data.reason : "sunday";
    return { kind: "closed", reason };
  }
  const slots = parseSlots(data.slots);
  return slots ? { kind: "open", slots } : error;
}
