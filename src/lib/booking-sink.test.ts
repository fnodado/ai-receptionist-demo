import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { submitBooking } from "./booking-sink";

const booking = {
  name: "Juan Dela Cruz",
  phone: "0917 555 0199",
  email: "juan.private@example.com",
  service: "Teeth cleaning",
  preferred_datetime: "Sat 10am",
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

  it("uses a BDS-XXXXXX reference", async () => {
    const r = await submitBooking(booking);
    expect(r.reference).toMatch(/^BDS-[A-Z0-9]{6}$/);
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
