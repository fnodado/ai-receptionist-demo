import { describe, expect, it } from "vitest";
import { getClientIp, validateChatRequest, type ChatMessage } from "./limits";

const u = (content: string): ChatMessage => ({ role: "user", content });
const a = (content: string): ChatMessage => ({ role: "assistant", content });

function convo(userTurns: number): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (let i = 0; i < userTurns; i++) {
    if (i > 0) out.push(a("ok"));
    out.push(u(`q${i}`));
  }
  return out;
}

describe("validateChatRequest", () => {
  it("accepts a valid conversation", () => {
    const r = validateChatRequest({ messages: [u("hi"), a("hello"), u("book me")] });
    expect(r).toEqual({ ok: true, messages: [u("hi"), a("hello"), u("book me")] });
  });

  it("trims content and strips extra fields", () => {
    const r = validateChatRequest({ messages: [{ role: "user", content: "  hi  ", extra: 1 }] });
    expect(r).toEqual({ ok: true, messages: [u("hi")] });
  });

  it("allows 500 chars, rejects 501 with 413", () => {
    expect(validateChatRequest({ messages: [u("x".repeat(500))] }).ok).toBe(true);
    expect(validateChatRequest({ messages: [u("x".repeat(501))] })).toMatchObject({
      ok: false, status: 413, code: "message_too_long",
    });
  });

  it("measures length after trimming", () => {
    expect(validateChatRequest({ messages: [u(" " + "x".repeat(500) + " ")] }).ok).toBe(true);
  });

  it("rejects an over-long earlier user message with 413", () => {
    const r = validateChatRequest({ messages: [u("x".repeat(501)), a("ok"), u("hi")] });
    expect(r).toMatchObject({ ok: false, status: 413 });
  });

  it("rejects huge assistant messages with 400", () => {
    expect(validateChatRequest({ messages: [u("hi"), a("x".repeat(1500)), u("a")] }).ok).toBe(true);
    expect(validateChatRequest({ messages: [u("hi"), a("x".repeat(1501)), u("a")] })).toMatchObject({
      ok: false, status: 400, code: "invalid_request",
    });
  });

  it("allows turn 20 and blocks turn 21 with 429", () => {
    expect(validateChatRequest({ messages: convo(20) }).ok).toBe(true);
    expect(validateChatRequest({ messages: convo(21) })).toMatchObject({
      ok: false, status: 429, code: "turn_limit",
      message: "This chat has reached its limit of 20 messages. Tap 'New chat' to start over.",
    });
  });

  it.each([
    ["null", null],
    ["string", "hi"],
    ["array", []],
    ["no messages", {}],
    ["messages not array", { messages: "x" }],
    ["empty array", { messages: [] }],
    ["null item", { messages: [null] }],
    ["bad role", { messages: [{ role: "system", content: "hi" }] }],
    ["non-string content", { messages: [{ role: "user", content: 5 }] }],
    ["missing content", { messages: [{ role: "user" }] }],
    ["empty content", { messages: [u("")] }],
    ["whitespace content", { messages: [u("   ")] }],
    ["too many messages", { messages: Array.from({ length: 41 }, () => a("x")) }],
  ])("rejects bad shape: %s", (_n, body) => {
    expect(validateChatRequest(body)).toMatchObject({ ok: false, status: 400, code: "invalid_request" });
  });

  it("requires first and last message to be user", () => {
    expect(validateChatRequest({ messages: [a("hi"), u("x")] }).ok).toBe(false);
    expect(validateChatRequest({ messages: [u("x"), a("hi")] }).ok).toBe(false);
  });

  it("requires alternating roles", () => {
    expect(validateChatRequest({ messages: [u("a"), u("b")] })).toMatchObject({ ok: false, status: 400 });
    expect(validateChatRequest({ messages: [u("a"), a("b"), a("c"), u("d")] })).toMatchObject({ ok: false, status: 400 });
  });
});

describe("getClientIp", () => {
  it("uses first x-forwarded-for hop, trimmed", () => {
    expect(getClientIp(new Headers({ "x-forwarded-for": " 1.1.1.1 , 2.2.2.2" }))).toBe("1.1.1.1");
  });
  it("falls back to x-real-ip", () => {
    expect(getClientIp(new Headers({ "x-real-ip": "3.3.3.3" }))).toBe("3.3.3.3");
  });
  it("prefers x-forwarded-for over x-real-ip", () => {
    expect(getClientIp(new Headers({ "x-forwarded-for": "1.1.1.1", "x-real-ip": "3.3.3.3" }))).toBe("1.1.1.1");
  });
  it("returns unknown when absent or blank", () => {
    expect(getClientIp(new Headers())).toBe("unknown");
    expect(getClientIp(new Headers({ "x-forwarded-for": " " }))).toBe("unknown");
  });
});
