// Dentist-aware availability for the demo clinic. Pure code (no "server-only"), so Vitest imports it.
// Open times = each dentist's duty hours, minus lunch, minus the clinic's own (dummy) appointments,
// minus calendar events that name that dentist (or name no dentist at all).
import type { Service } from "@/lib/booking";
import { MAX_DAYS_AHEAD, manilaInstantMs, parseDateOnly, serviceMinutes, SLOT_MINUTES, type BusyInterval } from "@/lib/calendar";

const H = (h: number, m = 0) => h * 60 + m;
const LUNCH = { start: H(12), end: H(13) };
const MIN_LEAD_MS = 30 * 60 * 1000;
export const CHECKUP_MINUTES = 30;

type Duty = { start: number; end: number };
export type Dentist = {
  /** Display and matching name, e.g. "Dr. Reyes". Calendar events naming it block only this dentist. */
  name: string;
  role: string;
  services: readonly Service[];
  /** Duty hours by weekday (0 = Sunday), minutes since midnight. */
  duty: Partial<Record<number, Duty>>;
};

const GENERAL_COMMON: Service[] = [
  "Consultation / check-up",
  "Cleaning",
  "Ceramic filling (inlay/onlay)",
  "Simple extraction",
  "Periapical X-ray",
  "Panoramic X-ray",
  "CBCT 3D X-ray",
  "Other / not sure",
];
const GEN_FULL: Duty = { start: H(9), end: H(18) };
const GEN_SUN: Duty = { start: H(9), end: H(16) };
const SPEC: Duty = { start: H(10), end: H(17) };

export const DENTISTS: readonly Dentist[] = [
  {
    name: "Dr. Reyes",
    role: "general dentist",
    services: [...GENERAL_COMMON, "Deep cleaning", "Fluoride varnish", "Pit and fissure sealant", "Dentures"],
    duty: { 1: GEN_FULL, 3: GEN_FULL, 5: GEN_FULL, 6: GEN_FULL },
  },
  {
    name: "Dr. Mendoza",
    role: "general dentist",
    services: [...GENERAL_COMMON, "Root canal treatment", "Dental crown"],
    duty: { 2: GEN_FULL, 4: GEN_FULL, 6: GEN_FULL, 0: GEN_SUN },
  },
  {
    name: "Dr. Villanueva",
    role: "general dentist",
    services: [...GENERAL_COMMON, "Teeth whitening (in-office)"],
    duty: { 1: GEN_FULL, 2: GEN_FULL, 4: GEN_FULL, 5: GEN_FULL, 0: GEN_SUN },
  },
  {
    name: "Dr. Santos",
    role: "pediatric dentist (6 months to 17 years)",
    services: [
      "Kids check-up and cleaning",
      "Consultation / check-up",
      "Cleaning",
      "Fluoride varnish",
      "Pit and fissure sealant",
      "Simple extraction",
    ],
    duty: { 3: SPEC, 5: SPEC, 0: { start: H(10), end: H(16) } },
  },
  {
    name: "Dr. Soriano",
    role: "oral surgeon",
    services: ["Consultation / check-up", "Surgical extraction", "Wisdom tooth removal", "Dental implant", "CBCT 3D X-ray"],
    duty: { 2: SPEC, 4: SPEC, 6: SPEC },
  },
  {
    name: "Dr. Lim",
    role: "orthodontist",
    services: [
      "Consultation / check-up",
      "Metal braces",
      "Self-ligating braces",
      "Invisalign",
      "Braces adjustment",
      "Bracket repair",
      "Retainers",
      "Cephalometric X-ray",
    ],
    duty: { 1: SPEC, 3: SPEC, 6: SPEC },
  },
  {
    name: "Dr. Navarro",
    role: "TMJ specialist",
    services: ["TMJ consultation", "TMJ splint therapy"],
    duty: { 2: SPEC, 5: SPEC, 0: { start: H(10), end: H(15) } },
  },
];

export const DENTIST_NAMES = DENTISTS.map((d) => d.name);

export function findDentist(name: string | null | undefined): Dentist | undefined {
  if (!name) return undefined;
  const n = name.toLowerCase().replace(/^dr\.?\s*/, "");
  return DENTISTS.find((d) => d.name.toLowerCase().replace(/^dr\.?\s*/, "") === n);
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// --- Dummy clinic appointments -------------------------------------------------------------------
// Stand-ins for bookings made at the front desk. Deterministic per dentist and date (FNV-1a hash), so
// the same day always looks the same and a re-check never "frees" a slot.
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 0x100000000;
}

/** Front-desk appointments for one dentist on one day, as minutes-since-midnight ranges. */
export function clinicAppointments(dentist: Dentist, date: string): Duty[] {
  const p = parseDateOnly(date);
  if (!p) return [];
  const duty = dentist.duty[new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay()];
  if (!duty) return [];
  const out: Duty[] = [];
  let t = duty.start;
  while (t < duty.end) {
    if (t >= LUNCH.start && t < LUNCH.end) {
      t = LUNCH.end;
      continue;
    }
    const r = hash(`${dentist.name}|${date}|${t}`);
    if (r < 0.3) {
      const len = r < 0.1 ? 30 : r < 0.22 ? 60 : 90;
      const end = Math.min(t + len, duty.end, t < LUNCH.start ? LUNCH.start : duty.end);
      out.push({ start: t, end });
      t = end;
    } else {
      t += SLOT_MINUTES;
    }
  }
  return out;
}

// --- Calendar events ----------------------------------------------------------------------------
/** A busy calendar interval; `dentist` is set when the event title names one ("Dr. Reyes"). */
export type CalendarEvent = BusyInterval & { dentist?: string };

/** Calendar events that block this dentist: those naming them, and those naming no dentist at all. */
export function eventsFor(dentist: Dentist, events: CalendarEvent[]): BusyInterval[] {
  return events.filter((e) => !e.dentist || e.dentist === dentist.name);
}

// --- Availability -------------------------------------------------------------------------------
export type DentistDay = { dentist: string; role: string; duty: string; open: string[] };
export type AvailabilityResult =
  | { ok: true; date: string; weekday: string; minutes: number; dentists: DentistDay[] }
  | { ok: false; reason: "bad_date" | "past" | "too_far" | "no_dentist_that_day" | "dentist_not_for_service"; detail: string };

const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

function dayIndex(date: string, now: Date): number {
  const p = parseDateOnly(date)!;
  const local = new Date(now.getTime() + 8 * 60 * 60_000);
  const today = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  return Math.round((Date.UTC(p.y, p.mo - 1, p.d) - today) / 86_400_000);
}

// clinic.md: the last appointment starts 1 hour before the dentist's duty ends.
const LAST_START_BEFORE_END = 60;

function fits(start: number, minutes: number, duty: Duty): boolean {
  const end = start + minutes;
  if (start < duty.start || end > duty.end || start > duty.end - LAST_START_BEFORE_END) return false;
  return !(start < LUNCH.end && end > LUNCH.start);
}

function openTimesFor(dentist: Dentist, date: string, minutes: number, events: CalendarEvent[], now: Date): string[] {
  const p = parseDateOnly(date)!;
  const duty = dentist.duty[new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay()];
  if (!duty) return [];
  const toMs = (min: number) => manilaInstantMs(p.y, p.mo, p.d, Math.floor(min / 60), min % 60);
  const busy: BusyInterval[] = [
    ...clinicAppointments(dentist, date).map((a) => ({ startMs: toMs(a.start), endMs: toMs(a.end) })),
    ...eventsFor(dentist, events),
  ];
  const open: string[] = [];
  for (let t = duty.start; t + minutes <= duty.end; t += SLOT_MINUTES) {
    if (!fits(t, minutes, duty)) continue;
    const s = toMs(t);
    const e = toMs(t + minutes);
    if (s <= now.getTime() + MIN_LEAD_MS) continue;
    if (busy.some((b) => s < b.endMs && e > b.startMs)) continue;
    open.push(hhmm(t));
  }
  return open;
}

/** Visit length: the service, plus a 30-minute check-up right before it when needed. */
export function visitMinutes(service: string, checkupFirst: boolean): number {
  return serviceMinutes(service) + (checkupFirst ? CHECKUP_MINUTES : 0);
}

export function dentistsFor(service: Service): Dentist[] {
  return DENTISTS.filter((d) => d.services.includes(service));
}

function serviceDays(list: Dentist[]): string {
  const days = new Set<number>();
  for (const d of list) for (const k of Object.keys(d.duty)) days.add(Number(k));
  return [1, 2, 3, 4, 5, 6, 0].filter((d) => days.has(d)).map((d) => WEEKDAYS[d]).join(", ");
}

export function checkAvailability(
  q: { date: string; service: Service; dentist: string | null; checkupFirst: boolean },
  events: CalendarEvent[],
  now: Date,
): AvailabilityResult {
  const p = parseDateOnly(q.date);
  if (!p) return { ok: false, reason: "bad_date", detail: "Use a real date as YYYY-MM-DD." };
  const idx = dayIndex(q.date, now);
  if (idx < 0) return { ok: false, reason: "past", detail: "That date has passed." };
  if (idx > MAX_DAYS_AHEAD) return { ok: false, reason: "too_far", detail: `Bookings open up to ${MAX_DAYS_AHEAD} days ahead.` };

  const weekdayNum = new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay();
  let list = dentistsFor(q.service);
  const wanted = findDentist(q.dentist);
  if (wanted) {
    if (!wanted.services.includes(q.service)) {
      return {
        ok: false,
        reason: "dentist_not_for_service",
        detail: `${wanted.name} does not do "${q.service}". Dentists who do: ${list.map((d) => d.name).join(", ")}.`,
      };
    }
    list = [wanted];
  }
  const onDuty = list.filter((d) => d.duty[weekdayNum]);
  if (onDuty.length === 0) {
    return {
      ok: false,
      reason: "no_dentist_that_day",
      detail: `${wanted ? wanted.name + " is" : `No dentist who does "${q.service}" is`} not on duty on ${WEEKDAYS[weekdayNum]}. Days available: ${serviceDays(list)}.`,
    };
  }
  const minutes = visitMinutes(q.service, q.checkupFirst);
  return {
    ok: true,
    date: q.date,
    weekday: WEEKDAYS[weekdayNum],
    minutes,
    dentists: onDuty.map((d) => {
      const duty = d.duty[weekdayNum]!;
      return { dentist: d.name, role: d.role, duty: `${hhmm(duty.start)}-${hhmm(duty.end)}`, open: openTimesFor(d, q.date, minutes, events, now) };
    }),
  };
}

/** Is this exact start free for this dentist? Used again right before a booking is sent. */
export function isDentistSlotFree(
  q: { start_local: string; service: Service; dentist: string; checkupFirst: boolean },
  events: CalendarEvent[],
  now: Date,
): boolean {
  const [date, time] = q.start_local.split("T");
  const r = checkAvailability({ date, service: q.service, dentist: q.dentist, checkupFirst: q.checkupFirst }, events, now);
  return r.ok && r.dentists.length === 1 && r.dentists[0].open.includes(time);
}

/** Text for the model: compact, one line per dentist. */
export function availabilityText(r: AvailabilityResult, service: string): string {
  if (!r.ok) return `No open times. ${r.detail}`;
  const lines = r.dentists.map((d) =>
    d.open.length
      ? `${d.dentist} (${d.role}, on duty ${d.duty}): ${d.open.join(", ")}`
      : `${d.dentist} (${d.role}, on duty ${d.duty}): fully booked`,
  );
  return [
    `Open start times on ${r.weekday} ${r.date} for "${service}" (visit length ${r.minutes} min, clinic time):`,
    ...lines,
    "Only offer times from this list. These are live clinic times; staff still confirm every request.",
  ].join("\n");
}

// --- Staff view ---------------------------------------------------------------------------------
export type CellKind = "off" | "lunch" | "open" | "clinic" | "chat" | "blocked";
export type BoardColumn = { dentist: string; role: string; duty: string; cells: CellKind[] };
export type Board = { date: string; weekday: string; times: string[]; columns: BoardColumn[] };

const BOARD_START = H(9);
const BOARD_END = H(18);

/** One day's front-desk board: every dentist on duty, in 30-minute cells from 09:00 to 18:00. */
export function dayBoard(date: string, events: CalendarEvent[]): Board | null {
  const p = parseDateOnly(date);
  if (!p) return null;
  const weekdayNum = new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay();
  const times: string[] = [];
  for (let t = BOARD_START; t < BOARD_END; t += SLOT_MINUTES) times.push(hhmm(t));
  const toMs = (min: number) => manilaInstantMs(p.y, p.mo, p.d, Math.floor(min / 60), min % 60);

  const columns = DENTISTS.filter((d) => d.duty[weekdayNum]).map((d) => {
    const duty = d.duty[weekdayNum]!;
    const clinic = clinicAppointments(d, date);
    const mine = eventsFor(d, events);
    const cells = times.map((_, i): CellKind => {
      const t = BOARD_START + i * SLOT_MINUTES;
      if (t < duty.start || t >= duty.end) return "off";
      if (t >= LUNCH.start && t < LUNCH.end) return "lunch";
      const s = toMs(t);
      const e = toMs(t + SLOT_MINUTES);
      const hit = mine.find((ev) => s < ev.endMs && e > ev.startMs) as CalendarEvent | undefined;
      if (hit) return hit.dentist ? "chat" : "blocked";
      if (clinic.some((a) => t < a.end && t + SLOT_MINUTES > a.start)) return "clinic";
      return "open";
    });
    return { dentist: d.name, role: d.role, duty: `${hhmm(duty.start)}-${hhmm(duty.end)}`, cells };
  });
  return { date, weekday: WEEKDAYS[weekdayNum], times, columns };
}

/** Today's date in clinic time, YYYY-MM-DD. */
export function clinicToday(now: Date): string {
  return new Date(now.getTime() + 8 * 60 * 60_000).toISOString().slice(0, 10);
}

/** YYYY-MM-DD shifted by whole days. */
export function shiftDate(date: string, days: number): string {
  const p = parseDateOnly(date)!;
  return new Date(Date.UTC(p.y, p.mo - 1, p.d + days)).toISOString().slice(0, 10);
}
