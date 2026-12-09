import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { listBusy, limited } = vi.hoisted(() => ({ listBusy: vi.fn(), limited: vi.fn() }));
vi.mock("@/lib/calendar-api", () => ({ listBusy }));
vi.mock("@/lib/chat-http", () => ({
  rateLimited: limited,
  availabilityRateLimiter: {},
  errorResponse: (status: number, code: string, message: string) =>
    Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store" } }),
}));

import { GET } from "./route";

const req = (qs: string) => new Request(`http://localhost/api/availability${qs}`);
const ymd = (offsetDays: number) => new Date(Date.now() + 8 * 3600_000 + offsetDays * 86400_000).toISOString().slice(0, 10);
// Next weekday (Mon-Fri) at least 3 days ahead, in clinic time.
function weekday(): string {
  for (let i = 3; i < 12; i++) {
    const d = ymd(i);
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd >= 1 && wd <= 5) return d;
  }
  throw new Error("unreachable");
}

beforeEach(() => {
  listBusy.mockReset();
  listBusy.mockResolvedValue([]);
  limited.mockReset();
  limited.mockReturnValue(null);
});

describe("GET /api/availability", () => {
  it.each(["", "?date=", "?date=2026-13-40", "?date=tomorrow", "?date=2026-1-1"])("400 for %s", async (qs) => {
    const res = await GET(req(qs));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_request");
    expect(listBusy).not.toHaveBeenCalled();
  });

  it("returns the slot grid, no-store", async () => {
    const date = weekday();
    const res = await GET(req(`?date=${date}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body.date).toBe(date);
    expect(body.closed).toBe(false);
    expect(body.slots[0]).toEqual({ time: "09:00", available: true });
    expect(body.slots.map((s: { time: string }) => s.time)).not.toContain("12:00");
  });

  it("marks a busy slot unavailable and leaks no event details", async () => {
    const date = weekday();
    const start = Date.parse(`${date}T10:00:00+08:00`);
    listBusy.mockResolvedValue([{ startMs: start, endMs: start + 1800_000 }]);
    const body = await (await GET(req(`?date=${date}`))).json();
    expect(body.slots.find((s: { time: string }) => s.time === "10:00").available).toBe(false);
    expect(body.slots.find((s: { time: string }) => s.time === "10:30").available).toBe(true);
    expect(Object.keys(body).sort()).toEqual(["closed", "date", "slots"]);
  });

  it("fails open when the calendar is unreachable", async () => {
    listBusy.mockResolvedValue(null);
    const body = await (await GET(req(`?date=${weekday()}`))).json();
    expect(body.slots.every((s: { available: boolean }) => s.available)).toBe(true);
  });

  it("closed days: reason and empty slots, no calendar lookup", async () => {
    const past = await (await GET(req(`?date=${ymd(-2)}`))).json();
    expect(past).toEqual({ date: ymd(-2), closed: true, reason: "past", slots: [] });
    const far = await (await GET(req(`?date=${ymd(90)}`))).json();
    expect(far).toMatchObject({ closed: true, reason: "too_far", slots: [] });
    let sunday = "";
    for (let i = 3; i < 12; i++) if (new Date(`${ymd(i)}T00:00:00Z`).getUTCDay() === 0) sunday = ymd(i);
    const s = await (await GET(req(`?date=${sunday}`))).json();
    expect(s).toMatchObject({ closed: true, reason: "sunday", slots: [] });
    expect(listBusy).not.toHaveBeenCalled();
  });

  it("passes the rate-limit response through", async () => {
    limited.mockReturnValue(new Response("slow down", { status: 429 }));
    expect((await GET(req(`?date=${weekday()}`))).status).toBe(429);
    expect(listBusy).not.toHaveBeenCalled();
  });
});
