import { describe, expect, it } from "vitest";

import { applyEvent } from "./api";

describe("applyEvent", () => {
  it("appends deltas", () => {
    expect(applyEvent("Hel", { type: "delta", text: "lo" })).toEqual({ text: "Hello" });
  });

  it("replace resets the text (server-side fallback)", () => {
    expect(applyEvent("partial", { type: "replace", text: "" })).toEqual({ text: "" });
  });

  it("done yields the final reply and booking", () => {
    const r = applyEvent("x", { type: "done", reply: "Final", booking: { reference: "BDS-1", mode: "demo" } });
    expect(r.result).toEqual({ ok: true, reply: "Final", booking: { reference: "BDS-1", mode: "demo" }, form: null });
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
