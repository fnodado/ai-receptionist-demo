import { describe, expect, it } from "vitest";

import { SERVICES } from "./booking";
import { SERVICE_MINUTES, buildEventBody, planHold, serviceMinutes } from "./calendar";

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

  it("skips Sundays", () => {
    expect(plan("2026-12-13T10:00")).toEqual({ ok: false, reason: "sunday" });
  });

  it("Saturday closes at 15:00: 14:00 ok, 14:30 rejected", () => {
    expect(plan("2026-12-12T14:00").ok).toBe(true);
    expect(plan("2026-12-12T14:30")).toEqual({ ok: false, reason: "outside_hours" });
    expect(plan("2026-12-12T14:00", "Root canal treatment")).toEqual({ ok: false, reason: "outside_hours" });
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
