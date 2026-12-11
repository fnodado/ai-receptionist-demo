import { afterEach, describe, expect, it, vi } from "vitest";

import { applyEvent, sendChat } from "./api";

describe("applyEvent", () => {
  it("appends deltas", () => {
    expect(applyEvent("Hel", { type: "delta", text: "lo" })).toEqual({ text: "Hello" });
  });

  it("replace resets the text (server-side fallback)", () => {
    expect(applyEvent("partial", { type: "replace", text: "" })).toEqual({ text: "" });
  });

  it("done yields the final reply and booking", () => {
    const r = applyEvent("x", { type: "done", reply: "Final", booking: { reference: "SDC-1", mode: "demo" } });
    expect(r.result).toEqual({
      ok: true,
      reply: "Final",
      booking: { reference: "SDC-1", mode: "demo" },
      form: null,
      ended: false,
    });
  });

  it("done with ended:true marks the chat as ended", () => {
    const r = applyEvent("x", { type: "done", reply: "Closing", booking: null, form: null, ended: true });
    expect(r.result).toEqual({ ok: true, reply: "Closing", booking: null, form: null, ended: true });
  });

  it("ended must be exactly true", () => {
    const r = applyEvent("x", { type: "done", reply: "Hi", ended: "yes" });
    expect(r.result).toMatchObject({ ok: true, ended: false });
  });

  it("error yields an api error with the server's code", () => {
    const r = applyEvent("x", { type: "error", code: "offline", message: "Offline" });
    expect(r.result).toMatchObject({ ok: false, kind: "api", code: "offline", message: "Offline" });
  });

  it("ignores junk", () => {
    expect(applyEvent("x", null)).toEqual({ text: "x" });
    expect(applyEvent("x", { type: "delta", text: 5 })).toEqual({ text: "x" });
  });
});

describe("sendChat plain JSON reply", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads ended from a JSON reply (server-side closing line, no stream)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ reply: "Closing", booking: null, form: null, ended: true })),
    );
    expect(await sendChat([{ role: "user", content: "hi" }])).toEqual({
      ok: true,
      reply: "Closing",
      booking: null,
      form: null,
      ended: true,
    });
  });
});
