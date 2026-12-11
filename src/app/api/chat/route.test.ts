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
import { CLOSING_LINES } from "@/lib/end-chat";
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
    runChat.mockResolvedValue({ reply: "ok", booking: { reference: "SDC-ABC123", mode: "demo" } });
    const res = await POST(req({ messages: [{ role: "user", content: "book" }] }));
    expect((await res.json()).booking).toEqual({ reference: "SDC-ABC123", mode: "demo" });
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
    const json = await res.json();
    expect(json.error.code).toBe("turn_limit");
    expect(json.error.message).not.toMatch(/demo/i);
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

  describe("ended chats", () => {
    const ended = { reply: CLOSING_LINES.ceb, booking: null, form: null, ended: true };

    it("after end_chat, the same IP gets the closing line for new chats without calling Claude", async () => {
      const info = vi.spyOn(console, "info").mockImplementation(() => {});
      const ip = "198.51.100.10";
      runChat.mockResolvedValueOnce(ended);
      const first = await POST(req({ messages: [{ role: "user", content: "troll" }] }, ip));
      expect(await first.json()).toEqual(ended);
      expect(runChat).toHaveBeenCalledTimes(1);

      // A fresh history (e.g. "New chat" or a modified client) from the same IP.
      const again = await POST(req({ messages: [{ role: "user", content: "How much is a cleaning?" }] }, ip));
      expect(again.status).toBe(200);
      expect(again.headers.get("Cache-Control")).toBe("no-store");
      expect(await again.json()).toEqual({ reply: CLOSING_LINES.ceb, booking: null, form: null, ended: true });
      expect(runChat).toHaveBeenCalledTimes(1);

      const logs = info.mock.calls.map((c) => String(c[0]));
      expect(logs).toContain("[chat] blocked ended_ip");
      expect(logs.join(" ")).not.toContain(ip);
      expect(logs.join(" ")).not.toContain("cleaning");

      // Other IPs are unaffected.
      expect((await POST(req({ messages: [{ role: "user", content: "hi" }] }, "198.51.100.11"))).status).toBe(200);
      expect(runChat).toHaveBeenCalledTimes(2);
    });

    it("an off_topic end closes only that chat; a new chat from the same IP still reaches Claude", async () => {
      const ip = "198.51.100.30";
      runChat.mockResolvedValueOnce({ ...ended, endReason: "off_topic" });
      await POST(req({ messages: [{ role: "user", content: "troll" }] }, ip));
      runChat.mockResolvedValueOnce({ reply: "Cleaning is 1,200-1,800 PHP.", booking: null, form: null, ended: false });
      const again = await POST(req({ messages: [{ role: "user", content: "How much is a cleaning?" }] }, ip));
      expect(again.status).toBe(200);
      expect(runChat).toHaveBeenCalledTimes(2);
    });

    it("marks the IP after a streamed (SSE) end too", async () => {
      const ip = "198.51.100.20";
      runChat.mockImplementationOnce(async (_m: unknown, opts: { onEvent: (e: unknown) => void }) => {
        opts.onEvent({ type: "replace", text: CLOSING_LINES.en });
        return { reply: CLOSING_LINES.en, booking: null, form: null, ended: true };
      });
      const res = await POST(req({ messages: [{ role: "user", content: "troll" }] }, ip));
      expect(await res.text()).toContain('"ended":true');
      const again = await POST(req({ messages: [{ role: "user", content: "hi" }] }, ip));
      expect((await again.json()).reply).toBe(CLOSING_LINES.en);
      expect(runChat).toHaveBeenCalledTimes(1);
    });

    it("a closing line in the history short-circuits without calling Claude", async () => {
      vi.spyOn(console, "info").mockImplementation(() => {});
      const res = await POST(
        req({
          messages: [
            { role: "user", content: "troll" },
            { role: "assistant", content: CLOSING_LINES.tl },
            { role: "user", content: "still here" },
          ],
        }),
      );
      expect(await res.json()).toEqual({ reply: CLOSING_LINES.tl, booking: null, form: null, ended: true });
      expect(runChat).not.toHaveBeenCalled();
    });

    it("a normal reply does not flag the IP", async () => {
      const ip = "198.51.100.30";
      await POST(req({ messages: [{ role: "user", content: "hi" }] }, ip));
      await POST(req({ messages: [{ role: "user", content: "hi again" }] }, ip));
      expect(runChat).toHaveBeenCalledTimes(2);
    });
  });

  describe("small talk", () => {
    it("thanks-only message gets a free reply without calling Claude", async () => {
      vi.spyOn(console, "info").mockImplementation(() => {});
      const res = await POST(
        req({
          messages: [
            { role: "user", content: "book me" },
            { role: "assistant", content: "Your request was received. Reference: SDC-ABC123." },
            { role: "user", content: "Salamat kaayo!" },
          ],
        }),
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json).toMatchObject({ booking: null, form: null, ended: false });
      expect(json.reply).toMatch(/Walay sapayan|Way problema/);
      expect(runChat).not.toHaveBeenCalled();
    });

    it("thanks after a question goes to Claude (could be an answer)", async () => {
      await POST(
        req({
          messages: [
            { role: "user", content: "book me" },
            { role: "assistant", content: "Is it OK to send these details to the clinic?" },
            { role: "user", content: "thanks" },
          ],
        }),
      );
      expect(runChat).toHaveBeenCalledTimes(1);
    });

    it.each(["ok", "yes", "sige", "oo", "thanks, how much is cleaning?"])("%j goes to Claude", async (content) => {
      await POST(req({ messages: [{ role: "user", content }] }));
      expect(runChat).toHaveBeenCalledTimes(1);
    });

    it("small talk still counts toward the rate limit", async () => {
      vi.spyOn(console, "info").mockImplementation(() => {});
      const ip = "198.51.100.40";
      for (let i = 0; i < 10; i++) {
        expect((await POST(req({ messages: [{ role: "user", content: "thanks" }] }, ip))).status).toBe(200);
      }
      expect((await POST(req({ messages: [{ role: "user", content: "thanks" }] }, ip))).status).toBe(429);
      expect(runChat).not.toHaveBeenCalled();
    });
  });
});
