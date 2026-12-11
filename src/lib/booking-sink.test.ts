import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { accessToken } = vi.hoisted(() => ({ accessToken: vi.fn() }));
vi.mock("@/lib/google-auth", () => ({
  googleCredsConfigured: () => Boolean(process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL && process.env.GOOGLE_PRIVATE_KEY),
  googleAccessToken: accessToken,
}));

import { submitBooking } from "./booking-sink";

const booking = {
  name: "Juan Dela Cruz",
  phone: "0917 555 0199",
  email: "juan.private@example.com",
  service: "Teeth cleaning",
  preferred_datetime: "Sat 10am",
  start_local: null as string | null,
  notes: "sensitive note",
};

let logs: string[];

function captureLogs() {
  logs = [];
  const push = (...a: unknown[]) => logs.push(a.map(String).join(" "));
  vi.spyOn(console, "info").mockImplementation(push);
  vi.spyOn(console, "error").mockImplementation(push);
  vi.spyOn(console, "warn").mockImplementation(push);
  vi.spyOn(console, "log").mockImplementation(push);
}

beforeEach(() => {
  vi.stubEnv("N8N_WEBHOOK_URL", "");
  vi.stubEnv("N8N_WEBHOOK_SECRET", "");
  vi.stubEnv("GOOGLE_CALENDAR_ID", "");
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_EMAIL", "");
  vi.stubEnv("GOOGLE_PRIVATE_KEY", "");
  accessToken.mockReset();
  accessToken.mockResolvedValue("tok");
  captureLogs();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function expectNoPii() {
  const all = logs.join("\n");
  for (const s of [booking.name, booking.phone, booking.email, booking.notes, "s3cret"]) {
    expect(all).not.toContain(s);
  }
}

describe("submitBooking", () => {
  it("returns demo mode when URL unset and does not call fetch", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const r = await submitBooking(booking);
    expect(r).toMatchObject({ ok: true, mode: "demo" });
    expect(f).not.toHaveBeenCalled();
    expect(logs.join("\n")).toContain("has_phone=true");
    expectNoPii();
  });

  it("uses a SDC-XXXXXX reference", async () => {
    const r = await submitBooking(booking);
    expect(r.reference).toMatch(/^SDC-[A-Z0-9]{6}$/);
  });

  it("posts to the webhook with the secret header", async () => {
    vi.stubEnv("N8N_WEBHOOK_URL", "https://n8n.example.com/webhook/x");
    vi.stubEnv("N8N_WEBHOOK_SECRET", "s3cret");
    const f = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", f);
    const r = await submitBooking(booking);
    expect(r).toMatchObject({ ok: true, mode: "webhook" });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("https://n8n.example.com/webhook/x");
    expect(init.method).toBe("POST");
    expect(init.headers["x-demo-secret"]).toBe("s3cret");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ ...booking, source: "ai-receptionist-demo", reference: r.reference });
    expect(typeof body.submitted_at).toBe("string");
    expectNoPii();
  });

  it("omits the secret header when no secret is set", async () => {
    vi.stubEnv("N8N_WEBHOOK_URL", "https://n8n.example.com/webhook/x");
    const f = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", f);
    await submitBooking(booking);
    expect(f.mock.calls[0][1].headers["x-demo-secret"]).toBeUndefined();
  });

  it("returns ok false on non-2xx", async () => {
    vi.stubEnv("N8N_WEBHOOK_URL", "https://n8n.example.com/webhook/x?token=abc");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("no", { status: 500 })));
    const r = await submitBooking(booking);
    expect(r).toMatchObject({ ok: false, mode: "webhook" });
    expect(logs.join("\n")).toContain("status=500");
    expect(logs.join("\n")).not.toContain("token=abc");
    expectNoPii();
  });

  it("returns ok false on timeout or network error", async () => {
    vi.stubEnv("N8N_WEBHOOK_URL", "https://n8n.example.com/webhook/x");
    const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(timeout));
    expect(await submitBooking(booking)).toMatchObject({ ok: false, mode: "webhook" });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    expect(await submitBooking(booking)).toMatchObject({ ok: false, mode: "webhook" });
    expectNoPii();
  });

  it("refuses non-https URLs except localhost", async () => {
    const f = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", f);
    vi.stubEnv("N8N_WEBHOOK_URL", "http://n8n.example.com/webhook/x");
    expect(await submitBooking(booking)).toMatchObject({ ok: false, mode: "webhook" });
    expect(f).not.toHaveBeenCalled();
    vi.stubEnv("N8N_WEBHOOK_URL", "http://localhost:5678/webhook/x");
    expect(await submitBooking(booking)).toMatchObject({ ok: true, mode: "webhook" });
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe("submitBooking calendar hold", () => {
  const CAL_URL = "https://www.googleapis.com/calendar/v3/calendars/clinic%40group.calendar.google.com/events?sendUpdates=none";

  function enableCalendar() {
    vi.stubEnv("GOOGLE_CALENDAR_ID", "clinic@group.calendar.google.com");
    vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_EMAIL", "sa@example.iam.gserviceaccount.com");
    vi.stubEnv("GOOGLE_PRIVATE_KEY", "key");
    vi.stubEnv("N8N_WEBHOOK_URL", "https://n8n.example.com/webhook/x");
  }

  // A valid future slot: next Monday-Friday 10:00 clinic time, well ahead of now.
  function futureStart(): string {
    const d = new Date(Date.now() + 14 * 86400_000);
    for (let i = 0; i < 7; i++) {
      const local = new Date(d.getTime() + 8 * 3600_000 + i * 86400_000);
      if (local.getUTCDay() !== 0) return `${local.toISOString().slice(0, 10)}T10:00`;
    }
    throw new Error("unreachable");
  }

  it("is off without GOOGLE_CALENDAR_ID and makes no calendar call", async () => {
    const f = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", f);
    vi.stubEnv("N8N_WEBHOOK_URL", "https://n8n.example.com/webhook/x");
    const r = await submitBooking({ ...booking, start_local: futureStart() });
    expect(r).toMatchObject({ ok: true, mode: "webhook", calendar: "off" });
    expect(f).toHaveBeenCalledTimes(1);
    expect(accessToken).not.toHaveBeenCalled();
  });

  it("creates an event alongside the webhook (no invites) and logs no PII", async () => {
    enableCalendar();
    const f = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", f);
    const start_local = futureStart();
    const r = await submitBooking({ ...booking, service: "Cleaning", start_local });
    expect(r).toMatchObject({ ok: true, mode: "webhook", calendar: "created" });
    expect(accessToken).toHaveBeenCalledWith(["https://www.googleapis.com/auth/calendar.events"]);
    const call = f.mock.calls.find((c) => c[0] === CAL_URL);
    expect(call).toBeDefined();
    expect(call![1].headers.authorization).toBe("Bearer tok");
    expect(call![1].signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(call![1].body);
    expect(body.attendees).toBeUndefined();
    expect(body.start.timeZone).toBe("Asia/Manila");
    expect(body.summary).toContain("REQUEST (unconfirmed)");
    const webhook = JSON.parse(f.mock.calls.find((c) => c[0] === "https://n8n.example.com/webhook/x")![1].body);
    expect(webhook.start_local).toBe(start_local);
    expect(logs.join("\n")).toContain(`[calendar] hold created ref=${r.reference}`);
    expectNoPii();
  });

  it("works in demo mode too", async () => {
    enableCalendar();
    vi.stubEnv("N8N_WEBHOOK_URL", "");
    const f = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", f);
    const r = await submitBooking({ ...booking, start_local: futureStart() });
    expect(r).toMatchObject({ ok: true, mode: "demo", calendar: "created" });
  });

  it("skips (booking still ok) when there is no usable start", async () => {
    enableCalendar();
    const f = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", f);
    const r = await submitBooking({ ...booking, start_local: null });
    expect(r).toMatchObject({ ok: true, calendar: "skipped" });
    expect(f).toHaveBeenCalledTimes(1);
    expect(logs.join("\n")).toContain("hold skipped");
    expect(logs.join("\n")).toContain("reason=no_start");
  });

  it("calendar HTTP failure does not fail the booking", async () => {
    enableCalendar();
    const f = vi.fn(async (url: string) => new Response("{}", { status: url === CAL_URL ? 403 : 200 }));
    vi.stubGlobal("fetch", f);
    const r = await submitBooking({ ...booking, start_local: futureStart() });
    expect(r).toMatchObject({ ok: true, mode: "webhook", calendar: "failed" });
    expect(logs.join("\n")).toContain("hold failed");
    expect(logs.join("\n")).toContain("status=403");
    expectNoPii();
  });

  it("token or network errors do not fail the booking", async () => {
    enableCalendar();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 200 })));
    accessToken.mockRejectedValue(new Error("invalid_grant for sa@example.iam.gserviceaccount.com"));
    const r = await submitBooking({ ...booking, start_local: futureStart() });
    expect(r).toMatchObject({ ok: true, calendar: "failed" });
    expect(logs.join("\n")).not.toContain("invalid_grant");
    expectNoPii();
  });

  it("webhook failure skips the hold so no orphan event is left", async () => {
    enableCalendar();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => new Response("{}", { status: url === CAL_URL ? 200 : 500 })),
    );
    const r = await submitBooking({ ...booking, start_local: futureStart() });
    expect(r).toMatchObject({ ok: false, mode: "webhook", calendar: "skipped" });
    const calls = (fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    expect(calls.some((c) => c[0] === CAL_URL)).toBe(false);
  });

  describe("busy check", () => {
    const LIST_PREFIX = "https://www.googleapis.com/calendar/v3/calendars/clinic%40group.calendar.google.com/events?timeMin=";

    // Fetch fake: list calls return `items`, webhook 200, hold POST 200.
    function fakeFetch(items: unknown, listStatus = 200) {
      return vi.fn(async (url: string, init?: { method?: string }) => {
        if (url.startsWith(LIST_PREFIX)) return new Response(JSON.stringify({ items }), { status: listStatus });
        void init;
        return new Response("{}", { status: 200 });
      });
    }
    const posts = (f: ReturnType<typeof fakeFetch>) => f.mock.calls.filter((c) => c[1]?.method === "POST");

    it("taken time: nothing sent, no hold, reason slot_taken", async () => {
      enableCalendar();
      const start_local = futureStart();
      const day = start_local.slice(0, 10);
      const f = fakeFetch([{ start: { dateTime: `${day}T09:45:00+08:00` }, end: { dateTime: `${day}T10:15:00+08:00` }, summary: "Secret Patient" }]);
      vi.stubGlobal("fetch", f);
      const r = await submitBooking({ ...booking, service: "Cleaning", start_local });
      expect(r).toMatchObject({ ok: false, reason: "slot_taken" });
      expect(posts(f)).toHaveLength(0);
      expectNoPii();
    });

    it("event ending exactly at the start is not a conflict", async () => {
      enableCalendar();
      const start_local = futureStart();
      const day = start_local.slice(0, 10);
      const f = fakeFetch([{ start: { dateTime: `${day}T09:00:00+08:00` }, end: { dateTime: `${day}T10:00:00+08:00` } }]);
      vi.stubGlobal("fetch", f);
      const r = await submitBooking({ ...booking, service: "Cleaning", start_local });
      expect(r).toMatchObject({ ok: true, calendar: "created" });
      expect(posts(f)).toHaveLength(2);
    });

    it("cancelled and transparent events are ignored", async () => {
      enableCalendar();
      const start_local = futureStart();
      const day = start_local.slice(0, 10);
      const ev = { start: { dateTime: `${day}T10:00:00+08:00` }, end: { dateTime: `${day}T11:00:00+08:00` } };
      vi.stubGlobal("fetch", fakeFetch([{ ...ev, status: "cancelled" }, { ...ev, transparency: "transparent" }]));
      expect(await submitBooking({ ...booking, start_local })).toMatchObject({ ok: true });
    });

    it("fails open (and logs a reason) when the lookup fails", async () => {
      enableCalendar();
      const f = fakeFetch([], 500);
      vi.stubGlobal("fetch", f);
      const r = await submitBooking({ ...booking, start_local: futureStart() });
      expect(r).toMatchObject({ ok: true });
      expect(logs.join("\n")).toContain("[calendar] busy lookup failed reason=status_500");
      expectNoPii();
    });

    it("no lookup when the calendar is off", async () => {
      const f = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
      vi.stubGlobal("fetch", f);
      await submitBooking({ ...booking, start_local: futureStart() });
      expect(f).not.toHaveBeenCalled();
    });
  });
});
