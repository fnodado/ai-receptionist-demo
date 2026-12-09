import { afterEach, describe, expect, it, vi } from "vitest";
import { sendChat } from "./api";
import { EMPTY_FREE_CHECKUP, toPayload } from "./FreeCheckupForm";
import {
  addDays,
  formatSlotDate,
  closedMessage,
  dateBounds,
  fetchAvailability,
  formatSlotTime,
  localClosedReason,
  manilaToday,
  NO_SLOTS_MESSAGE,
  slotValue,
} from "./slots";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

describe("dates", () => {
  it("uses the Manila calendar day", () => {
    expect(manilaToday(new Date("2026-12-09T17:00:00Z"))).toBe("2026-12-10"); // 01:00 in Manila
    expect(manilaToday(new Date("2026-12-09T15:59:00Z"))).toBe("2026-12-09");
  });
  it("bounds are today .. +60 days", () => {
    expect(dateBounds(new Date("2026-12-09T04:00:00Z"))).toEqual({ min: "2026-12-09", max: "2027-02-07" });
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
  });
  it("flags typed dates outside the range", () => {
    const b = { min: "2026-12-09", max: "2027-02-07" };
    expect(localClosedReason("2026-12-08", b)).toBe("past");
    expect(localClosedReason("2027-02-08", b)).toBe("too_far");
    expect(localClosedReason("2026-12-09", b)).toBeNull();
  });
});

describe("formatting", () => {
  it("formats 12-hour times", () => {
    expect(formatSlotTime("09:00")).toBe("9:00 AM");
    expect(formatSlotTime("10:00")).toBe("10:00 AM");
    expect(formatSlotTime("12:30")).toBe("12:30 PM");
    expect(formatSlotTime("13:30")).toBe("1:30 PM");
  });
  it("closed messages", () => {
    expect(closedMessage("sunday")).toBe("We're closed on Sundays — please pick another day.");
    expect(NO_SLOTS_MESSAGE).toBe("No open times left that day — try another day.");
  });
});

describe("fetchAvailability", () => {
  it("returns slots, keeping taken ones as unavailable", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      json({ date: "2026-12-14", closed: false, slots: [{ time: "09:00", available: true }, { time: "09:30", available: false }] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const r = await fetchAvailability("2026-12-14");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/availability?date=2026-12-14");
    expect(r).toEqual({ kind: "open", slots: [{ time: "09:00", available: true }, { time: "09:30", available: false }] });
  });
  it("maps closed days", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ date: "2026-12-13", closed: true, reason: "sunday", slots: [] })));
    expect(await fetchAvailability("2026-12-13")).toEqual({ kind: "closed", reason: "sunday" });
  });
  it("errors on non-2xx, network failure and malformed bodies", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ error: { code: "rate_limited", message: "x" } }, 429)));
    expect((await fetchAvailability("2026-12-14")).kind).toBe("error");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    expect((await fetchAvailability("2026-12-14")).kind).toBe("error");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ closed: false, slots: [{ time: 9 }] })));
    expect((await fetchAvailability("2026-12-14")).kind).toBe("error");
  });
  it("rethrows aborts so stale requests are ignored", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("aborted", "AbortError")));
    await expect(fetchAvailability("2026-12-14")).rejects.toThrow("aborted");
  });
});

describe("free check-up submit", () => {
  it("sends slot and drops the UI-only day", () => {
    const payload = toPayload({ ...EMPTY_FREE_CHECKUP, slot: slotValue("2026-12-14", "10:00"), slotDate: "2026-12-14" });
    expect(payload.slot).toBe("2026-12-14T10:00");
    expect("slotDate" in payload).toBe(false);
    expect("preferredDatetime" in payload).toBe(false);
  });
  it("surfaces 409 slot_taken as an api error the chat uses to reopen the form", async () => {
    const message = "Sorry, that time was just taken. Please pick another time.";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ error: { code: "slot_taken", message } }, 409)));
    const r = await sendChat([{ role: "user", content: "x" }], undefined, undefined, {
      endpoint: "/api/free-checkup",
      body: { form: toPayload(EMPTY_FREE_CHECKUP) },
    });
    expect(r).toEqual({ ok: false, kind: "api", status: 409, code: "slot_taken", message });
  });
});

describe("formatSlotDate", () => {
  it("formats a clinic date without shifting it", () => {
    expect(formatSlotDate("2026-12-14")).toBe("Mon, Dec 14");
  });
});
