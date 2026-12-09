import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { rows, append, listBusy, insertHold } = vi.hoisted(() => ({
  rows: vi.fn(),
  append: vi.fn(),
  listBusy: vi.fn(),
  insertHold: vi.fn(),
}));
vi.mock("@/lib/lead-store", () => ({ getLeadStore: () => ({ mode: "memory", rows, append }) }));
vi.mock("@/lib/calendar-api", () => ({ listBusy, insertHold }));
vi.mock("@/lib/booking-sink", () => ({ makeReference: () => "BDS-ABC123" }));

import { parseFreeCheckup } from "./free-checkup";
import { outcomeNote, submitFreeCheckup } from "./free-checkup-service";

// Monday 2026-12-07 08:00 Manila.
const NOW = new Date("2026-12-07T00:00:00Z");
const SLOT = "2026-12-14T10:00";

function form(slot = SLOT) {
  const r = parseFreeCheckup({
    fullName: "Maria Santos",
    mobile: "0917 123 4567",
    email: "maria@example.com",
    slot,
    note: "",
    privacyConsent: true,
  });
  if (!r.ok) throw new Error(r.errors.join());
  return r.form;
}

beforeEach(() => {
  rows.mockReset().mockResolvedValue([]);
  append.mockReset().mockResolvedValue(undefined);
  listBusy.mockReset().mockResolvedValue([]);
  insertHold.mockReset().mockResolvedValue("created");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("submitFreeCheckup", () => {
  it("saves the row with a readable time, then creates a 30-min request hold", async () => {
    const r = await submitFreeCheckup(form(), NOW);
    expect(r).toEqual({ status: "created", reference: "BDS-ABC123" });
    expect(append.mock.calls[0][0][5]).toBe("Mon 14 Dec 2026, 10:00 AM");
    expect(insertHold).toHaveBeenCalledTimes(1);
    const [ref, body] = insertHold.mock.calls[0];
    expect(ref).toBe("BDS-ABC123");
    expect(body.summary).toBe("REQUEST (unconfirmed) – FREE first check-up – Maria S.");
    expect(body.start.dateTime).toBe("2026-12-14T10:00:00");
    expect(body.end.dateTime).toBe("2026-12-14T10:30:00");
    expect(body.attendees).toBeUndefined();
    expect(body.description).toContain("09171234567");
    expect(body.description).toContain("Call to confirm.");
    expect(append.mock.invocationCallOrder[0]).toBeLessThan(insertHold.mock.invocationCallOrder[0]);
  });

  it("hold failure does not fail the sign-up", async () => {
    insertHold.mockResolvedValue("failed");
    expect(await submitFreeCheckup(form(), NOW)).toMatchObject({ status: "created" });
    expect(append).toHaveBeenCalled();
  });

  it("taken slot: slot_taken, nothing saved, no hold", async () => {
    const start = Date.parse("2026-12-14T10:00:00+08:00");
    listBusy.mockResolvedValue([{ startMs: start - 900_000, endMs: start + 900_000 }]);
    expect(await submitFreeCheckup(form(), NOW)).toEqual({ status: "slot_taken" });
    expect(append).not.toHaveBeenCalled();
    expect(insertHold).not.toHaveBeenCalled();
  });

  it("an event ending exactly at the slot start does not block it", async () => {
    const start = Date.parse("2026-12-14T10:00:00+08:00");
    listBusy.mockResolvedValue([{ startMs: start - 3600_000, endMs: start }]);
    expect(await submitFreeCheckup(form(), NOW)).toMatchObject({ status: "created" });
  });

  it.each(["2026-12-14T12:00", "2026-12-13T10:00", "2026-12-07T08:30", "2026-12-14T10:15"])(
    "invalid slot %s: slot_taken without touching sheet or calendar",
    async (slot) => {
      expect(await submitFreeCheckup(form(slot), NOW)).toEqual({ status: "slot_taken" });
      expect(rows).not.toHaveBeenCalled();
      expect(listBusy).not.toHaveBeenCalled();
      expect(append).not.toHaveBeenCalled();
    },
  );

  it("already claimed is checked before the calendar and creates nothing", async () => {
    rows.mockResolvedValue([["2026-12-01 10:00", "BDS-X", "Other", "09171234567", "x@y.com"]]);
    expect(await submitFreeCheckup(form(), NOW)).toEqual({ status: "already_claimed" });
    expect(listBusy).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
    expect(insertHold).not.toHaveBeenCalled();
  });

  it("calendar lookup failure (null) fails open", async () => {
    listBusy.mockResolvedValue(null);
    expect(await submitFreeCheckup(form(), NOW)).toMatchObject({ status: "created" });
  });

  it("sheet failure: unavailable, no hold", async () => {
    append.mockRejectedValue(new Error("boom"));
    expect(await submitFreeCheckup(form(), NOW)).toEqual({ status: "unavailable" });
    expect(insertHold).not.toHaveBeenCalled();
  });
});

describe("outcomeNote", () => {
  it("uses the readable time and no contact details", () => {
    const n = outcomeNote({ status: "created", reference: "BDS-ABC123" }, form());
    expect(n).toContain("Mon 14 Dec 2026, 10:00 AM");
    expect(n).not.toContain("09171234567");
    expect(n).not.toContain("maria@example.com");
  });
});
