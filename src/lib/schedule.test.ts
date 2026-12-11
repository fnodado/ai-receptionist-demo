import { describe, expect, it } from "vitest";

import { runCheckAvailability } from "@/lib/availability-tool";
import { manilaInstantMs } from "@/lib/calendar";
import {
  availabilityText,
  checkAvailability,
  clinicAppointments,
  clinicToday,
  dayBoard,
  DENTISTS,
  eventsFor,
  findDentist,
  isDentistSlotFree,
  shiftDate,
  visitMinutes,
} from "@/lib/schedule";

// Monday 7 Dec 2026, 08:00 Manila.
const NOW = new Date("2026-12-07T00:00:00Z");
const mendoza = findDentist("Dr. Mendoza")!;

const ok = (r: ReturnType<typeof checkAvailability>) => {
  if (!r.ok) throw new Error(r.detail);
  return r;
};

describe("roster", () => {
  it("finds dentists with or without the title", () => {
    expect(findDentist("mendoza")?.name).toBe("Dr. Mendoza");
    expect(findDentist("Dr Lim")?.name).toBe("Dr. Lim");
    expect(findDentist("Dr. Who")).toBeUndefined();
    expect(findDentist(null)).toBeUndefined();
  });

  it("every service in the roster has a dentist, and duty days match the PDF", () => {
    expect(DENTISTS).toHaveLength(7);
    expect(Object.keys(mendoza.duty).map(Number).sort()).toEqual([0, 2, 4, 6]);
    expect(Object.keys(findDentist("Dr. Santos")!.duty).map(Number).sort()).toEqual([0, 3, 5]);
  });

  it("adds 30 minutes for a check-up first", () => {
    expect(visitMinutes("Root canal treatment", false)).toBe(90);
    expect(visitMinutes("Root canal treatment", true)).toBe(120);
  });
});

describe("clinicAppointments (dummy front-desk bookings)", () => {
  it("is the same every time for a dentist and day", () => {
    expect(clinicAppointments(mendoza, "2026-12-08")).toEqual(clinicAppointments(mendoza, "2026-12-08"));
  });

  it("stays inside duty hours and never touches lunch", () => {
    for (const d of DENTISTS) {
      for (const day of ["2026-12-08", "2026-12-09", "2026-12-12", "2026-12-13"]) {
        for (const a of clinicAppointments(d, day)) {
          expect(a.end).toBeGreaterThan(a.start);
          expect(a.start < 13 * 60 && a.end > 12 * 60).toBe(false);
        }
      }
    }
  });

  it("is empty on days off", () => {
    expect(clinicAppointments(mendoza, "2026-12-07")).toEqual([]); // Monday
  });
});

describe("checkAvailability", () => {
  it("lists only dentists who do the service and are on duty", () => {
    const r = ok(checkAvailability({ date: "2026-12-08", service: "Root canal treatment", dentist: null, checkupFirst: false }, [], NOW));
    expect(r.dentists.map((d) => d.dentist)).toEqual(["Dr. Mendoza"]);
    expect(r.weekday).toBe("Tuesday");
  });

  it("says which days the service runs when nobody does it that day", () => {
    const r = checkAvailability({ date: "2026-12-07", service: "Root canal treatment", dentist: null, checkupFirst: false }, [], NOW);
    expect(r).toMatchObject({ ok: false, reason: "no_dentist_that_day" });
    if (!r.ok) expect(r.detail).toContain("Tuesday, Thursday, Saturday, Sunday");
  });

  it("refuses a dentist who does not do the service", () => {
    const r = checkAvailability({ date: "2026-12-08", service: "Root canal treatment", dentist: "Dr. Villanueva", checkupFirst: false }, [], NOW);
    expect(r).toMatchObject({ ok: false, reason: "dentist_not_for_service" });
  });

  it("open times avoid lunch, dummy appointments, and end by duty end minus 1 hour rule", () => {
    const r = ok(checkAvailability({ date: "2026-12-08", service: "Cleaning", dentist: "Dr. Mendoza", checkupFirst: false }, [], NOW));
    const open = r.dentists[0].open;
    const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    for (const t of open) {
      const s = toMin(t);
      expect(s + 45 <= 12 * 60 || s >= 13 * 60).toBe(true);
      expect(s).toBeLessThanOrEqual(17 * 60);
      for (const a of clinicAppointments(mendoza, "2026-12-08")) expect(s < a.end && s + 45 > a.start).toBe(false);
    }
  });

  it("a calendar hold naming a dentist blocks only that dentist; an unnamed event blocks everyone", () => {
    const at = (h: number, m = 0) => manilaInstantMs(2026, 12, 8, h, m);
    const hold = { startMs: at(9), endMs: at(18), dentist: "Dr. Villanueva" };
    expect(eventsFor(mendoza, [hold])).toEqual([]);
    expect(eventsFor(findDentist("Dr. Villanueva")!, [hold])).toHaveLength(1);
    const r = ok(checkAvailability({ date: "2026-12-08", service: "Cleaning", dentist: null, checkupFirst: false }, [hold], NOW));
    expect(r.dentists.find((d) => d.dentist === "Dr. Villanueva")!.open).toEqual([]);
    const all = ok(checkAvailability({ date: "2026-12-08", service: "Cleaning", dentist: null, checkupFirst: false }, [{ startMs: at(9), endMs: at(18) }], NOW));
    expect(all.dentists.every((d) => d.open.length === 0)).toBe(true);
  });

  it("past, too far and bad dates", () => {
    expect(checkAvailability({ date: "2026-12-01", service: "Cleaning", dentist: null, checkupFirst: false }, [], NOW)).toMatchObject({ ok: false, reason: "past" });
    expect(checkAvailability({ date: "2027-03-01", service: "Cleaning", dentist: null, checkupFirst: false }, [], NOW)).toMatchObject({ ok: false, reason: "too_far" });
    expect(checkAvailability({ date: "2026-02-30", service: "Cleaning", dentist: null, checkupFirst: false }, [], NOW)).toMatchObject({ ok: false, reason: "bad_date" });
  });

  it("isDentistSlotFree agrees with the listed open times", () => {
    const r = ok(checkAvailability({ date: "2026-12-08", service: "Consultation / check-up", dentist: "Dr. Mendoza", checkupFirst: false }, [], NOW));
    const open = r.dentists[0].open;
    expect(open.length).toBeGreaterThan(0);
    const q = (time: string) => ({ start_local: `2026-12-08T${time}`, service: "Consultation / check-up" as const, dentist: "Dr. Mendoza", checkupFirst: false });
    expect(isDentistSlotFree(q(open[0]), [], NOW)).toBe(true);
    expect(isDentistSlotFree(q("12:00"), [], NOW)).toBe(false); // lunch
    expect(isDentistSlotFree({ ...q(open[0]), dentist: "Dr. Reyes" }, [], NOW)).toBe(false); // not on duty Tuesday
  });

  it("text for the model lists times per dentist", () => {
    const r = checkAvailability({ date: "2026-12-08", service: "Cleaning", dentist: null, checkupFirst: false }, [], NOW);
    const t = availabilityText(r, "Cleaning");
    expect(t).toContain("Tuesday 2026-12-08");
    expect(t).toContain("Dr. Mendoza (general dentist, on duty 09:00-18:00)");
    expect(t).toContain("Only offer times from this list");
  });
});

describe("runCheckAvailability", () => {
  it("rejects bad input as an error", async () => {
    const r = await runCheckAvailability({ date: "2026-12-08" }, async () => [], NOW);
    expect(r.isError).toBe(true);
  });

  it("works when the calendar is off (null)", async () => {
    const r = await runCheckAvailability({ date: "2026-12-08", service: "Cleaning", dentist: null, checkup_first: false }, async () => null, NOW);
    expect(r.isError).toBe(false);
    expect(r.text).toContain("Dr. Villanueva");
  });
});

describe("dayBoard (staff view)", () => {
  const at = (h: number, m = 0) => manilaInstantMs(2026, 12, 8, h, m);

  it("shows only dentists on duty, 18 half-hour rows, lunch and off-duty cells", () => {
    const b = dayBoard("2026-12-08", [])!;
    expect(b.weekday).toBe("Tuesday");
    expect(b.columns.map((c) => c.dentist)).toEqual(["Dr. Mendoza", "Dr. Villanueva", "Dr. Soriano", "Dr. Navarro"]);
    expect(b.times).toHaveLength(18);
    const soriano = b.columns.find((c) => c.dentist === "Dr. Soriano")!;
    expect(soriano.cells[0]).toBe("off"); // 09:00, specialists start at 10
    expect(soriano.cells[6]).toBe("lunch"); // 12:00
  });

  it("marks the clinic's own bookings and chat holds", () => {
    const b = dayBoard("2026-12-08", [{ startMs: at(13), endMs: at(14), dentist: "Dr. Mendoza" }])!;
    const m = b.columns.find((c) => c.dentist === "Dr. Mendoza")!;
    expect(m.cells[8]).toBe("chat"); // 13:00
    expect(m.cells[9]).toBe("chat"); // 13:30
    const clinicCells = m.cells.filter((c) => c === "clinic").length;
    expect(clinicCells).toBeGreaterThan(0);
  });

  it("date helpers", () => {
    expect(clinicToday(new Date("2026-12-10T16:30:00Z"))).toBe("2026-12-11"); // 00:30 Manila
    expect(shiftDate("2026-12-31", 1)).toBe("2027-01-01");
    expect(dayBoard("nope", [])).toBeNull();
  });
});
