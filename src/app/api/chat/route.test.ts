import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const runChat = vi.hoisted(() => vi.fn());

vi.mock("@/lib/claude", () => {
  class ChatError extends Error {
    code: "not_configured" | "upstream_error";
    status: 502 | 503;
    reason: string;
    constructor(code: "not_configured" | "upstream_error", message: string, reason: string) {
      super(message);
      this.code = code;
      this.status = code === "not_configured" ? 503 : 502;
      this.reason = reason;
    }
  }
  return { runChat, ChatError };
});

import { ChatError } from "@/lib/claude";
import { POST } from "./route";

let ipCounter = 0;
function req(body: unknown, ip?: string, raw = false): Request {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip ?? `10.0.0.${++ipCounter}` },
    body: raw ? (body as string) : JSON.stringify(body),
  });
}
const userMsgs = (n: number) =>
  Array.from({ length: n * 2 - 1 }, (_, i) => ({ role: i % 2 === 0 ? "user" : "assistant", content: `m${i}` }));

beforeEach(() => {
  runChat.mockReset();
  runChat.mockResolvedValue({ reply: "hi", booking: null });
});

describe("POST /api/chat", () => {
  it("200 with reply shape and no-store", async () => {
    const res = await POST(req({ messages: [{ role: "user", content: "hello" }] }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ reply: "hi", booking: null });
    expect(runChat).toHaveBeenCalledWith(
      [{ role: "user", content: "hello" }],
      expect.objectContaining({ onEvent: expect.any(Function) }),
    );
  });

  it("streams SSE deltas then a done event once text starts", async () => {
    runChat.mockImplementation(async (_m: unknown, opts: { onEvent: (e: unknown) => void }) => {
      opts.onEvent({ type: "delta", text: "Hel" });
      await new Promise((r) => setTimeout(r, 5));
      opts.onEvent({ type: "delta", text: "lo" });
      return { reply: "Hello", booking: null };
    });
    const res = await POST(req({ messages: [{ role: "user", content: "hello" }] }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toMatch(/text\/event-stream/);
    const events = (await res.text())
      .split("\n\n")
      .filter(Boolean)
      .map((f) => JSON.parse(f.replace(/^data: /, "")));
    expect(events).toEqual([
      { type: "delta", text: "Hel" },
      { type: "delta", text: "lo" },
      { type: "done", reply: "Hello", booking: null },
    ]);
  });

  it("an error after streaming started becomes an SSE error event", async () => {
    runChat.mockImplementation(async (_m: unknown, opts: { onEvent: (e: unknown) => void }) => {
      opts.onEvent({ type: "delta", text: "Hi" });
      await new Promise((r) => setTimeout(r, 5));
      throw new ChatError("upstream_error", "Try again", "server_error");
    });
    const res = await POST(req({ messages: [{ role: "user", content: "hello" }] }));
    const body = await res.text();
    expect(body).toContain('"type":"error"');
    expect(body).toContain('"code":"upstream_error"');
  });

  it("200 passes booking through", async () => {
    runChat.mockResolvedValue({ reply: "ok", booking: { reference: "BDS-ABC123", mode: "demo" } });
    const res = await POST(req({ messages: [{ role: "user", content: "book" }] }));
    expect((await res.json()).booking).toEqual({ reference: "BDS-ABC123", mode: "demo" });
  });

  it("400 on bad JSON", async () => {
    const res = await POST(req("{not json", undefined, true));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_request");
    expect(runChat).not.toHaveBeenCalled();
  });

  it("400 on invalid shape", async () => {
    const res = await POST(req({ messages: "nope" }));
    expect(res.status).toBe(400);
  });

  it("413 when a message is over 500 chars", async () => {
    const res = await POST(req({ messages: [{ role: "user", content: "x".repeat(501) }] }));
    expect(res.status).toBe(413);
    expect((await res.json()).error.code).toBe("message_too_long");
    expect(runChat).not.toHaveBeenCalled();
  });

  it("accepts exactly 500 chars", async () => {
    const res = await POST(req({ messages: [{ role: "user", content: "x".repeat(500) }] }));
    expect(res.status).toBe(200);
  });

  it("429 turn_limit at 21 user turns, 200 at 20", async () => {
    const res = await POST(req({ messages: userMsgs(21) }));
    expect(res.status).toBe(429);
    expect((await res.json()).error.code).toBe("turn_limit");
    expect((await POST(req({ messages: userMsgs(20) }))).status).toBe(200);
  });

  it("429 rate_limited after 10 requests with Retry-After; other IPs unaffected", async () => {
    const ip = "203.0.113.77";
    const body = { messages: [{ role: "user", content: "hi" }] };
    for (let i = 0; i < 10; i++) expect((await POST(req(body, ip))).status).toBe(200);
    const res = await POST(req(body, ip));
    expect(res.status).toBe(429);
    expect((await res.json()).error.code).toBe("rate_limited");
    const retry = Number(res.headers.get("Retry-After"));
    expect(retry).toBeGreaterThanOrEqual(1);
    expect(retry).toBeLessThanOrEqual(60);
    expect((await POST(req(body, "203.0.113.78"))).status).toBe(200);
  });

  it("503 not_configured", async () => {
    runChat.mockRejectedValue(new ChatError("not_configured", "not configured", "missing_api_key"));
    const res = await POST(req({ messages: [{ role: "user", content: "hi" }] }));
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("not_configured");
  });

  it("502 upstream_error", async () => {
    runChat.mockRejectedValue(new ChatError("upstream_error", "busy", "rate_limited"));
    const res = await POST(req({ messages: [{ role: "user", content: "hi" }] }));
    expect(res.status).toBe(502);
    const json = await res.json();
    expect(json.error).toEqual({ code: "upstream_error", message: "busy" });
  });

  it("502 on unexpected error without leaking details", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    runChat.mockRejectedValue(new Error("ENOENT secret/path"));
    const res = await POST(req({ messages: [{ role: "user", content: "hi" }] }));
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain("ENOENT");
  });
});
