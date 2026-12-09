import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { create, submitBooking, fakeStream } = vi.hoisted(() => {
  const create = vi.fn();
  // Streams the message `create` resolves to: block starts plus one text delta per text block.
  const fakeStream = (params: unknown) => {
    const p: Promise<{ content: { type: string; text?: string }[] }> = create(params);
    return {
      async *[Symbol.asyncIterator]() {
        const m = await p;
        for (const [index, b] of m.content.entries()) {
          yield { type: "content_block_start", index, content_block: b.type === "text" ? { type: "text", text: "" } : b };
          if (b.type === "text") yield { type: "content_block_delta", index, delta: { type: "text_delta", text: b.text } };
        }
      },
      finalMessage: () => p,
    };
  };
  return { create, submitBooking: vi.fn(), fakeStream };
});

// Keep the real SDK (error classes, instanceof) but swap the network layer.
vi.mock("@anthropic-ai/sdk", async () => {
  const actual = await vi.importActual<typeof import("@anthropic-ai/sdk")>("@anthropic-ai/sdk");
  const Real = actual.default;
  class FakeAnthropic extends Real {
    constructor() {
      super({ apiKey: "test-key" });
      Object.defineProperty(this, "beta", { value: { messages: { stream: fakeStream } } });
    }
  }
  return { ...actual, default: FakeAnthropic };
});
vi.mock("@/lib/booking-sink", () => ({ submitBooking }));
vi.mock("@/lib/prompt", () => ({ buildSystemPrompt: () => "SYSTEM PROMPT" }));

import Anthropic from "@anthropic-ai/sdk";

import { ChatError, OFFLINE_MESSAGE, runChat } from "./claude";
import { CLOSING_LINES } from "./end-chat";

const history = [{ role: "user" as const, content: "hello" }];

const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const msg = (stop_reason: string | null, content: unknown[]) => ({
  id: "msg_1",
  model: "claude-opus-5-5",
  role: "assistant",
  stop_reason,
  content,
  usage,
});
const text = (t: string) => ({ type: "text", text: t });
const toolUse = (id: string, input: unknown, name = "request_booking") => ({ type: "tool_use", id, name, input });

const validInput = {
  name: "Juan Dela Cruz",
  phone: "0917 123 4567",
  email: null,
  service: "Cleaning",
  preferred_datetime: "Sat 10am",
  start_local: null,
  notes: null,
};

beforeEach(() => {
  create.mockReset();
  submitBooking.mockReset();
  submitBooking.mockResolvedValue({ ok: true, mode: "demo", reference: "BDS-ABC123", calendar: "off" });
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("runChat replies", () => {
  it("returns text on end_turn", async () => {
    create.mockResolvedValueOnce(msg("end_turn", [text("Hello there")]));
    expect(await runChat(history)).toEqual({ reply: "Hello there", booking: null, form: null, ended: false });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("falls back to a friendly line on empty end_turn", async () => {
    create.mockResolvedValueOnce(msg("end_turn", []));
    expect((await runChat(history)).reply).toMatch(/didn't catch/);
  });

  it("returns a friendly reply on refusal", async () => {
    create.mockResolvedValueOnce({ ...msg("refusal", []), stop_details: { category: "x" } });
    const r = await runChat(history);
    expect(r.reply).toMatch(/can't help with that/);
    expect(r.booking).toBeNull();
  });

  it("appends a truncation note on max_tokens", async () => {
    create.mockResolvedValueOnce(msg("max_tokens", [text("Partial answer")]));
    const r = await runChat(history);
    expect(r.reply).toContain("Partial answer");
    expect(r.reply).toContain("Reply cut short");
  });

  it("max_tokens with no text gives the fallback line", async () => {
    create.mockResolvedValueOnce(msg("max_tokens", []));
    expect((await runChat(history)).reply).toMatch(/couldn't finish/);
  });
});

describe("runChat tool loop", () => {
  it("valid booking: submits once and returns the reference", async () => {
    create
      .mockResolvedValueOnce(msg("tool_use", [text("Sending"), toolUse("tu_1", validInput)]))
      .mockResolvedValueOnce(msg("end_turn", [text("Done, ref BDS-ABC123")]));
    const r = await runChat(history);
    expect(submitBooking).toHaveBeenCalledTimes(1);
    expect(submitBooking.mock.calls[0][0]).toMatchObject({ name: "Juan Dela Cruz", service: "Cleaning" });
    expect(r.booking).toEqual({ reference: "BDS-ABC123", mode: "demo" });
    expect(r.reply).toContain("BDS-ABC123");
    const second = create.mock.calls[1][0].messages;
    const last = second[second.length - 1];
    expect(last.role).toBe("user");
    expect(last.content[0]).toMatchObject({ type: "tool_result", tool_use_id: "tu_1" });
    expect(last.content[0].is_error).toBeUndefined();
  });

  it("tool_result mentions the tentative hold only when one was created, and never says confirmed", async () => {
    submitBooking.mockResolvedValue({ ok: true, mode: "demo", reference: "BDS-ABC123", calendar: "created" });
    create
      .mockResolvedValueOnce(msg("tool_use", [toolUse("tu_1", validInput)]))
      .mockResolvedValueOnce(msg("end_turn", [text("ok")]));
    await runChat(history);
    const msgs = create.mock.calls[1][0].messages;
    const content = msgs[msgs.length - 1].content[0].content as string;
    expect(content).toContain("not yet confirmed");
    expect(content).toContain("tentative hold");
    expect(content).toContain("clinic will confirm");
  });

  it("taken time: tool_result says nothing was sent, no booking returned", async () => {
    submitBooking.mockResolvedValue({ ok: false, mode: "demo", reference: "BDS-X", calendar: "skipped", reason: "slot_taken" });
    create
      .mockResolvedValueOnce(msg("tool_use", [toolUse("tu_1", validInput)]))
      .mockResolvedValueOnce(msg("end_turn", [text("That time is taken, another time?")]));
    const r = await runChat(history);
    expect(r.booking).toBeNull();
    expect(r.reply).not.toMatch(/received|reference/i);
    const msgs = create.mock.calls[1][0].messages;
    const result = msgs[msgs.length - 1].content[0];
    expect(result.is_error).toBe(true);
    expect(result.content).toContain("That time is already booked. Nothing was sent.");
    expect(result.content).toContain("do not say by whom");
    expect(result.content).toContain("call request_booking again");
  });

  it("uses the booking fallback text when the model ends with no text", async () => {
    create
      .mockResolvedValueOnce(msg("tool_use", [toolUse("tu_1", validInput)]))
      .mockResolvedValueOnce(msg("end_turn", []));
    expect((await runChat(history)).reply).toContain("BDS-ABC123");
  });

  it("invalid tool input: is_error result sent back, nothing submitted", async () => {
    create
      .mockResolvedValueOnce(msg("tool_use", [toolUse("tu_1", { ...validInput, phone: null, email: null })]))
      .mockResolvedValueOnce(msg("end_turn", [text("Need a contact")]));
    const r = await runChat(history);
    expect(submitBooking).not.toHaveBeenCalled();
    expect(r.booking).toBeNull();
    const msgs = create.mock.calls[1][0].messages;
    const result = msgs[msgs.length - 1].content[0];
    expect(result).toMatchObject({ type: "tool_result", tool_use_id: "tu_1", is_error: true });
    expect(result.content).toMatch(/NOT sent/);
  });

  it("unknown tool name is rejected", async () => {
    create
      .mockResolvedValueOnce(msg("tool_use", [toolUse("tu_1", {}, "delete_everything")]))
      .mockResolvedValueOnce(msg("end_turn", [text("ok")]));
    await runChat(history);
    expect(submitBooking).not.toHaveBeenCalled();
    const msgs = create.mock.calls[1][0].messages;
    expect(msgs[msgs.length - 1].content[0].is_error).toBe(true);
  });

  it("sink failure (ok:false) returns is_error and no booking", async () => {
    submitBooking.mockResolvedValue({ ok: false, mode: "webhook", reference: "BDS-X" });
    create
      .mockResolvedValueOnce(msg("tool_use", [toolUse("tu_1", validInput)]))
      .mockResolvedValueOnce(msg("end_turn", [text("sorry")]));
    const r = await runChat(history);
    expect(r.booking).toBeNull();
    const msgs = create.mock.calls[1][0].messages;
    expect(msgs[msgs.length - 1].content[0].is_error).toBe(true);
  });

  it("sink throwing is contained", async () => {
    submitBooking.mockRejectedValue(new Error("boom"));
    create
      .mockResolvedValueOnce(msg("tool_use", [toolUse("tu_1", validInput)]))
      .mockResolvedValueOnce(msg("end_turn", [text("sorry")]));
    const r = await runChat(history);
    expect(r.reply).toBe("sorry");
    expect(r.booking).toBeNull();
  });

  it("second booking in one message is rejected, first reference kept", async () => {
    create
      .mockResolvedValueOnce(msg("tool_use", [toolUse("tu_1", validInput), toolUse("tu_2", validInput)]))
      .mockResolvedValueOnce(msg("end_turn", [text("done")]));
    const r = await runChat(history);
    expect(submitBooking).toHaveBeenCalledTimes(1);
    expect(r.booking?.reference).toBe("BDS-ABC123");
    const msgs = create.mock.calls[1][0].messages;
    const results = msgs[msgs.length - 1].content;
    expect(results).toHaveLength(2);
    expect(results[0].is_error).toBeUndefined();
    expect(results[1]).toMatchObject({ tool_use_id: "tu_2", is_error: true });
  });

  it("caps the loop at 3 model calls", async () => {
    create.mockImplementation(async () => msg("tool_use", [toolUse("tu_x", { bad: true })]));
    const r = await runChat(history);
    expect(create).toHaveBeenCalledTimes(3);
    expect(r.reply).toMatch(/couldn't finish/);
    expect(submitBooking).not.toHaveBeenCalled();
  });

  it("loop cap after a successful booking returns the booking fallback", async () => {
    create
      .mockResolvedValueOnce(msg("tool_use", [toolUse("tu_1", validInput)]))
      .mockResolvedValue(msg("tool_use", [toolUse("tu_2", validInput)]));
    const r = await runChat(history);
    expect(create).toHaveBeenCalledTimes(3);
    expect(submitBooking).toHaveBeenCalledTimes(1);
    expect(r.reply).toContain("BDS-ABC123");
  });

  it("appends assistant content verbatim between iterations", async () => {
    const content = [
      { type: "thinking", thinking: "hmm", signature: "sig" },
      text("Sending"),
      toolUse("tu_1", validInput),
    ];
    create
      .mockResolvedValueOnce(msg("tool_use", content))
      .mockResolvedValueOnce(msg("end_turn", [text("ok")]));
    await runChat(history);
    const msgs = create.mock.calls[1][0].messages;
    expect(msgs).toHaveLength(4);
    expect(msgs[0]).toEqual({ role: "user", content: "hello" });
    expect(msgs[1]).toMatchObject({ role: "system" });
    expect(msgs[2]).toEqual({ role: "assistant", content });
    expect(msgs[2].content).toBe(content);
  });
});

describe("runChat request params", () => {
  it("sends the contracted parameters", async () => {
    create.mockResolvedValueOnce(msg("end_turn", [text("hi")]));
    await runChat(history);
    const p = create.mock.calls[0][0];
    expect(p.model).toBe("claude-opus-5-5");
    expect(p.output_config).toEqual({ effort: "low" });
    expect(p.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(p.fallbacks).toBe("default");
    expect(p.system).toEqual([{ type: "text", text: "SYSTEM PROMPT", cache_control: { type: "ephemeral" } }]);
    expect(p).not.toHaveProperty("thinking");
    expect(p).not.toHaveProperty("tool_choice");
    expect(p.tools.map((t: { name: string }) => t.name)).toEqual(["request_booking", "show_free_checkup_form", "end_chat"]);
    expect(p.tools.every((t: { strict: boolean }) => t.strict)).toBe(true);
    expect(p.max_tokens).toBeGreaterThan(0);
  });

  it("adds the clinic time as a system message after the visitor's message, outside the cached prompt", async () => {
    create.mockResolvedValueOnce(msg("end_turn", [text("hi")]));
    await runChat(history, { now: new Date("2026-12-12T05:30:00Z") });
    const msgs = create.mock.calls[0][0].messages;
    expect(msgs).toHaveLength(2);
    expect(msgs[1].role).toBe("system");
    expect(msgs[1].content).toMatch(/Saturday, December 12, 2026/);
    expect(msgs[1].content).toMatch(/1:30\s?PM/i);
  });
});

describe("runChat free check-up form", () => {
  it("show_free_checkup_form sets form and continues the turn", async () => {
    create
      .mockResolvedValueOnce(msg("tool_use", [{ type: "tool_use", id: "tu_f", name: "show_free_checkup_form", input: {} }]))
      .mockResolvedValueOnce(msg("end_turn", [text("Fill in the form below!")]));
    const r = await runChat(history);
    expect(r).toEqual({ reply: "Fill in the form below!", booking: null, form: "free_checkup", ended: false });
    expect(create.mock.calls[1][0].messages.at(-1).content[0]).toMatchObject({ type: "tool_result", tool_use_id: "tu_f" });
    expect(submitBooking).not.toHaveBeenCalled();
  });

  it("server notes are added as system messages after the clinic time", async () => {
    create.mockResolvedValueOnce(msg("end_turn", [text("ok")]));
    await runChat(history, { notes: ["Outcome note"] });
    const msgs = create.mock.calls[0][0].messages;
    expect(msgs.at(-1)).toEqual({ role: "system", content: "Outcome note" });
  });
});

describe("runChat end_chat", () => {
  const endChat = (input: unknown, id = "tu_e") => toolUse(id, input, "end_chat");

  it("returns the fixed closing line with ended:true and makes no further model call", async () => {
    create.mockResolvedValueOnce(msg("tool_use", [endChat({ reason: "off_topic", language: "en" })]));
    const r = await runChat(history);
    expect(r).toEqual({ reply: CLOSING_LINES.en, booking: null, form: null, ended: true, endReason: "off_topic" });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("picks the closing line in the visitor's language", async () => {
    create.mockResolvedValueOnce(msg("tool_use", [endChat({ reason: "abuse", language: "ceb" })]));
    expect((await runChat(history)).reply).toBe(CLOSING_LINES.ceb);
  });

  it("replaces any streamed model text with the closing line", async () => {
    create.mockResolvedValueOnce(msg("tool_use", [text("Okay, bye."), endChat({ reason: "spam", language: "tl" })]));
    const events: unknown[] = [];
    const r = await runChat(history, { onEvent: (e) => events.push(e) });
    expect(events.at(-1)).toEqual({ type: "replace", text: CLOSING_LINES.tl });
    expect(r.reply).toBe(CLOSING_LINES.tl);
  });

  it("wins over other tools in the same response (nothing submitted, no form)", async () => {
    create.mockResolvedValueOnce(
      msg("tool_use", [
        toolUse("tu_1", validInput),
        { type: "tool_use", id: "tu_f", name: "show_free_checkup_form", input: {} },
        endChat({ reason: "off_topic", language: "en" }),
      ]),
    );
    const r = await runChat(history);
    expect(r.ended).toBe(true);
    expect(r.form).toBeNull();
    expect(submitBooking).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("logs only the reason (no text); unknown input still ends in English", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    create.mockResolvedValueOnce(msg("tool_use", [endChat({ reason: "bogus" })]));
    const r = await runChat([{ role: "user", content: "secret troll text" }]);
    expect(r.reply).toBe(CLOSING_LINES.en);
    const logs = info.mock.calls.map((c) => String(c[0]));
    expect(logs).toContain("[chat] ended reason=unknown");
    expect(logs.join(" ")).not.toContain("secret troll text");
  });
});

describe("runChat streaming", () => {
  it("emits text deltas and separates text blocks across tool iterations", async () => {
    create
      .mockResolvedValueOnce(msg("tool_use", [text("Sending now."), toolUse("tu_1", validInput)]))
      .mockResolvedValueOnce(msg("end_turn", [text("Done, ref BDS-ABC123")]));
    const events: unknown[] = [];
    const r = await runChat(history, { onEvent: (e) => events.push(e) });
    expect(events).toEqual([
      { type: "delta", text: "Sending now." },
      { type: "delta", text: "\n\n" },
      { type: "delta", text: "Done, ref BDS-ABC123" },
    ]);
    expect(r.reply).toBe("Sending now.\n\nDone, ref BDS-ABC123");
  });

  it("drops text from before a fallback block and emits a replace", async () => {
    create.mockResolvedValueOnce(
      msg("end_turn", [text("Partial from first model"), { type: "fallback", to: {}, from: {} }, text("Fallback answer")]),
    );
    const events: unknown[] = [];
    const r = await runChat(history, { onEvent: (e) => events.push(e) });
    expect(events).toContainEqual({ type: "replace", text: "" });
    expect(events.at(-1)).toEqual({ type: "delta", text: "Fallback answer" });
    expect(r.reply).toBe("Fallback answer");
  });
});

describe("runChat errors", () => {
  it("missing API key -> not_configured (503), no API call", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const err = await runChat(history).catch((e) => e);
    expect(err).toBeInstanceOf(ChatError);
    expect(err).toMatchObject({ code: "not_configured", status: 503 });
    expect(create).not.toHaveBeenCalled();
  });

  const h = new Headers();
  it.each([
    ["RateLimitError", () => Anthropic.APIError.generate(429, {}, "slow", h), "rate_limited"],
    ["BadRequestError", () => Anthropic.APIError.generate(400, {}, "bad", h), "bad_request"],
    ["InternalServerError", () => Anthropic.APIError.generate(500, {}, "oops", h), "server_error"],
    ["APIConnectionTimeoutError", () => new Anthropic.APIConnectionTimeoutError(), "timeout"],
    ["APIConnectionError", () => new Anthropic.APIConnectionError({ message: "down" }), "connection"],
    ["plain Error", () => new Error("weird"), "unknown"],
  ])("%s -> upstream_error (502)", async (_n, make, reason) => {
    create.mockRejectedValueOnce(make());
    const err = await runChat(history).catch((e) => e);
    expect(err).toBeInstanceOf(ChatError);
    expect(err).toMatchObject({ code: "upstream_error", status: 502, reason });
    expect(err.message).not.toMatch(/bad key|oops|weird/);
  });

  it.each([
    ["AuthenticationError (revoked key)", () => Anthropic.APIError.generate(401, {}, "bad key", h), "auth"],
    ["PermissionDeniedError", () => Anthropic.APIError.generate(403, {}, "no", h), "permission_denied"],
    ["402 PaymentRequired", () => Anthropic.APIError.generate(402, {}, "pay", h), "billing"],
    [
      "400 billing_error",
      () => Anthropic.APIError.generate(400, { type: "error", error: { type: "billing_error", message: "x" } }, "x", h),
      "billing",
    ],
    [
      "400 credit balance too low",
      () =>
        Anthropic.APIError.generate(
          400,
          { type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the API." } },
          "Your credit balance is too low",
          h,
        ),
      "billing",
    ],
  ])("%s -> offline (503)", async (_n, make, reason) => {
    create.mockRejectedValueOnce(make());
    const err = await runChat(history).catch((e) => e);
    expect(err).toBeInstanceOf(ChatError);
    expect(err).toMatchObject({ code: "offline", status: 503, reason, message: OFFLINE_MESSAGE });
  });

  it("missing API key shows the offline message", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const err = await runChat(history).catch((e) => e);
    expect(err.message).toBe(OFFLINE_MESSAGE);
  });

  it("logs never contain visitor text or booking PII", async () => {
    const logs: string[] = [];
    const push = (...a: unknown[]) => logs.push(a.map(String).join(" "));
    vi.spyOn(console, "info").mockImplementation(push);
    vi.spyOn(console, "warn").mockImplementation(push);
    vi.spyOn(console, "error").mockImplementation(push);
    create
      .mockResolvedValueOnce(msg("tool_use", [toolUse("tu_1", { ...validInput, phone: null, email: null })]))
      .mockResolvedValueOnce(msg("end_turn", [text("reply-text-xyz")]));
    await runChat([{ role: "user", content: "my-secret-message" }]);
    const all = logs.join("\n");
    expect(all).not.toContain("my-secret-message");
    expect(all).not.toContain("reply-text-xyz");
    expect(all).not.toContain("Juan Dela Cruz");
  });
});
