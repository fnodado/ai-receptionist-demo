import { describe, expect, it } from "vitest";

import { SERVICES } from "./booking";
import {
  SERVICE_MINUTES,
  buildCheckupEventBody,
  buildEventBody,
  computeDayAvailability,
  formatSlotReadable,
  isValidSlot,
  manilaInstantMs,
  overlapsBusy,
  planHold,
  serviceMinutes,
  slotRangeMs,
} from "./calendar";

// Monday 2026-12-07 08:00 in Manila (UTC+8).
const NOW = new Date("2026-12-07T00:00:00Z");

const plan = (start_local: string | null, service = "Consultation / check-up", now = NOW) =>
  planHold({ start_local, service }, now);

describe("SERVICE_MINUTES", () => {
  it("has a duration for every service and falls back to 30", () => {
    for (const s of SERVICES) expect(SERVICE_MINUTES[s]).toBeGreaterThan(0);
    expect(serviceMinutes("Something else")).toBe(30);
    expect(serviceMinutes("toString")).toBe(30);
  });
});

describe("planHold", () => {
  it("plans a normal weekday slot", () => {
    expect(plan("2026-12-08T10:00", "Cleaning")).toEqual({
      ok: true,
      start: "2026-12-08T10:00:00",
      end: "2026-12-08T10:45:00",
      minutes: 45,
    });
  });

  it("skips null and malformed values", () => {
    expect(plan(null)).toEqual({ ok: false, reason: "no_start" });
    expect(plan("tomorrow 10am")).toEqual({ ok: false, reason: "malformed" });
    expect(plan("2026-02-30T10:00")).toEqual({ ok: false, reason: "malformed" });
    expect(plan("2026-12-08T25:00")).toEqual({ ok: false, reason: "malformed" });
    expect(plan("2026-12-08T10:61")).toEqual({ ok: false, reason: "malformed" });
  });

  it("skips the past and anything within 30 minutes", () => {
    expect(plan("2026-12-01T10:00")).toEqual({ ok: false, reason: "in_past" });
  });

  it("needs more than 30 minutes of lead time", () => {
    // 09:00 Manila is 01:00Z. Now = 00:31Z (08:31 Manila) is only 29 min ahead.
    expect(plan("2026-12-07T09:00", "Consultation / check-up", new Date("2026-12-07T00:31:00Z"))).toEqual({
      ok: false,
      reason: "in_past",
    });
    expect(plan("2026-12-07T09:00", "Consultation / check-up", new Date("2026-12-07T00:29:00Z")).ok).toBe(true);
  });

  it("Sunday closes at 16:00: 15:00 ok, 15:30 rejected", () => {
    expect(plan("2026-12-13T10:00").ok).toBe(true);
    expect(plan("2026-12-13T15:00").ok).toBe(true);
    expect(plan("2026-12-13T15:30")).toEqual({ ok: false, reason: "outside_hours" });
    expect(plan("2026-12-13T15:00", "Root canal treatment")).toEqual({ ok: false, reason: "outside_hours" });
  });

  it("Saturday closes at 18:00 like weekdays", () => {
    expect(plan("2026-12-12T17:00").ok).toBe(true);
    expect(plan("2026-12-12T17:30")).toEqual({ ok: false, reason: "outside_hours" });
  });

  it("weekday close: 17:00 ok for 30 min, rejected for 90-min root canal", () => {
    expect(plan("2026-12-14T17:00").ok).toBe(true);
    expect(plan("2026-12-14T17:00", "Root canal treatment")).toEqual({ ok: false, reason: "outside_hours" });
    expect(plan("2026-12-14T17:30")).toEqual({ ok: false, reason: "outside_hours" });
  });

  it("rejects before opening", () => {
    expect(plan("2026-12-14T08:30")).toEqual({ ok: false, reason: "outside_hours" });
    expect(plan("2026-12-14T09:00").ok).toBe(true);
  });

  it("rejects starts inside lunch, allows 13:00", () => {
    expect(plan("2026-12-14T12:00")).toEqual({ ok: false, reason: "lunch" });
    expect(plan("2026-12-14T12:30")).toEqual({ ok: false, reason: "lunch" });
    expect(plan("2026-12-14T13:00").ok).toBe(true);
  });

  it("rejects holds that run into lunch", () => {
    expect(plan("2026-12-14T11:30", "Cleaning")).toEqual({ ok: false, reason: "lunch" });
    expect(plan("2026-12-14T11:15", "Cleaning").ok).toBe(true);
  });
});

describe("buildEventBody", () => {
  const b = {
    name: "Juan Dela Cruz",
    phone: "0917 555 0199",
    email: null,
    service: "Cleaning",
    preferred_datetime: "Tuesday 10am",
    start_local: "2026-12-08T10:00",
    notes: "first visit",
  };
  const p = plan("2026-12-08T10:00", "Cleaning");
  if (!p.ok) throw new Error("setup");
  const body = buildEventBody("BDS-ABC123", b, p);

  it("is an internal, opaque, unconfirmed event in Manila time", () => {
    expect(body.summary).toBe("REQUEST (unconfirmed) \u2013 Cleaning \u2013 Juan C.");
    expect(body.start).toEqual({ dateTime: "2026-12-08T10:00:00", timeZone: "Asia/Manila" });
    expect(body.end).toEqual({ dateTime: "2026-12-08T10:45:00", timeZone: "Asia/Manila" });
    expect(body.colorId).toBe("5");
    expect(body.transparency).toBe("opaque");
    expect("attendees" in body).toBe(false);
  });

  it("puts the details in the description", () => {
    expect(body.description).toContain("BDS-ABC123");
    expect(body.description).toContain("Juan Dela Cruz");
    expect(body.description).toContain("0917 555 0199");
    expect(body.description).toContain("Tuesday 10am");
    expect(body.description).toContain("first visit");
    expect(body.description).toContain("Call the patient to confirm");
  });
});

describe("computeDayAvailability", () => {
  const times = (date: string, busy: { startMs: number; endMs: number }[] | null = [], now = NOW) => {
    const r = computeDayAvailability(date, busy, now);
    if (!r || r.closed) throw new Error("closed");
    return r.slots;
  };
  const at = (h: number, m = 0) => manilaInstantMs(2026, 12, 14, h, m); // Mon 14 Dec 2026

  it("weekday: 09:00-17:00 every 30 min, no 12:00 or 12:30", () => {
    const t = times("2026-12-14").map((s) => s.time);
    expect(t[0]).toBe("09:00");
    expect(t.at(-1)).toBe("17:00");
    expect(t).toContain("11:30");
    expect(t).not.toContain("12:00");
    expect(t).not.toContain("12:30");
    expect(t).toContain("13:00");
    expect(t).toHaveLength(15);
  });

  it("Saturday ends at 17:00, Sunday at 15:00", () => {
    expect(times("2026-12-12").map((s) => s.time).at(-1)).toBe("17:00");
    const sun = times("2026-12-13").map((s) => s.time);
    expect(sun[0]).toBe("09:00");
    expect(sun.at(-1)).toBe("15:00");
  });

  it("past and too far are closed with a reason and no slots", () => {
    expect(computeDayAvailability("2026-12-06", [], NOW)).toMatchObject({ closed: true, reason: "past" });
    expect(computeDayAvailability("2027-02-05", [], NOW)).toMatchObject({ closed: false }); // day 60
    expect(computeDayAvailability("2027-02-06", [], NOW)).toMatchObject({ closed: true, reason: "too_far" });
  });

  it("bad dates return null", () => {
    for (const d of ["", "2026-13-01", "2026-02-30", "14-12-2026", "2026-12-1"]) {
      expect(computeDayAvailability(d, [], NOW)).toBeNull();
    }
  });

  it("lead time: slots at or before now + 30 min are unavailable today", () => {
    // 2026-12-07 08:00 Manila. Today is Monday: 09:00 is 60 min away (ok); use 08:45 as now.
    const now = new Date("2026-12-07T00:45:00Z"); // 08:45 Manila
    const s = times("2026-12-07", [], now);
    expect(s.find((x) => x.time === "09:00")?.available).toBe(false); // 15 min ahead
    expect(s.find((x) => x.time === "09:30")?.available).toBe(true); // 45 min ahead
    const exactly = new Date("2026-12-07T00:30:00Z"); // 08:30, 09:00 is exactly +30
    expect(times("2026-12-07", [], exactly).find((x) => x.time === "09:00")?.available).toBe(false);
  });

  it("busy overlap marks the slot unavailable", () => {
    const s = times("2026-12-14", [{ startMs: at(10, 10), endMs: at(10, 20) }]);
    expect(s.find((x) => x.time === "10:00")?.available).toBe(false);
    expect(s.find((x) => x.time === "09:30")?.available).toBe(true);
    expect(s.find((x) => x.time === "10:30")?.available).toBe(true);
  });

  it("an event ending exactly at slot start, or starting exactly at slot end, is not a conflict", () => {
    const s = times("2026-12-14", [{ startMs: at(9), endMs: at(10) }]);
    expect(s.find((x) => x.time === "09:30")?.available).toBe(false);
    expect(s.find((x) => x.time === "10:00")?.available).toBe(true);
    const s2 = times("2026-12-14", [{ startMs: at(10, 30), endMs: at(11) }]);
    expect(s2.find((x) => x.time === "10:00")?.available).toBe(true);
  });

  it("unknown calendar (null busy) fails open", () => {
    expect(times("2026-12-14", null).every((x) => x.available)).toBe(true);
  });

  it("contains only time and available (no event details)", () => {
    expect(Object.keys(times("2026-12-14")[0]).sort()).toEqual(["available", "time"]);
  });
});

describe("overlapsBusy", () => {
  it("is half-open", () => {
    expect(overlapsBusy(10, 20, [{ startMs: 0, endMs: 10 }])).toBe(false);
    expect(overlapsBusy(10, 20, [{ startMs: 20, endMs: 30 }])).toBe(false);
    expect(overlapsBusy(10, 20, [{ startMs: 19, endMs: 30 }])).toBe(true);
    expect(overlapsBusy(10, 20, [])).toBe(false);
  });
});

describe("isValidSlot", () => {
  it.each(["2026-12-14T09:00", "2026-12-14T11:30", "2026-12-14T13:00", "2026-12-14T17:00", "2026-12-12T14:00", "2026-12-13T10:00"])("accepts %s", (s) =>
    expect(isValidSlot(s, NOW)).toBe(true),
  );
  it.each([
    "2026-12-14T12:00", // lunch
    "2026-12-14T12:30",
    "2026-12-14T17:30", // last start is 17:00
    "2026-12-14T08:30",
    "2026-12-14T09:15", // off grid
    "2026-12-12T17:30", // Sat last start 17:00
    "2026-12-13T15:30", // Sun last start 15:00
    "2026-12-07T08:30", // within lead time
    "2026-12-01T10:00", // past
    "2027-02-08T10:00", // too far
    "2026-12-14 10:00",
    "tomorrow",
  ])("rejects %s", (s) => expect(isValidSlot(s, NOW)).toBe(false));
});

describe("slot helpers", () => {
  it("formats a readable Manila string", () => {
    expect(formatSlotReadable("2026-12-14T10:00")).toBe("Mon 14 Dec 2026, 10:00 AM");
    expect(formatSlotReadable("2026-12-14T13:30")).toBe("Mon 14 Dec 2026, 01:30 PM");
    expect(formatSlotReadable("2026-12-12T09:00")).toBe("Sat 12 Dec 2026, 09:00 AM");
  });
  it("slotRangeMs is 30 minutes", () => {
    const r = slotRangeMs("2026-12-14T10:00");
    expect(r.endMs - r.startMs).toBe(30 * 60_000);
    expect(new Date(r.startMs).toISOString()).toBe("2026-12-14T02:00:00.000Z");
  });
  it("builds an opaque check-up hold with no attendees", () => {
    const b = buildCheckupEventBody(
      "BDS-ABC123",
      { fullName: "Maria Santos", mobile: "09171234567", email: "m@x.com", note: "" },
      "2026-12-14T10:00",
    );
    expect(b.summary).toBe("REQUEST (unconfirmed) – FREE first check-up – Maria S.");
    expect(b.start).toEqual({ dateTime: "2026-12-14T10:00:00", timeZone: "Asia/Manila" });
    expect(b.end.dateTime).toBe("2026-12-14T10:30:00");
    expect(b.transparency).toBe("opaque");
    expect(b).not.toHaveProperty("attendees");
    expect(b.description).toContain("Reference: BDS-ABC123");
    expect(b.description).toContain("Call to confirm.");
  });
});
