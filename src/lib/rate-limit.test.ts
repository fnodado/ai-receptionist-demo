import { describe, expect, it } from "vitest";
import { createRateLimiter } from "./rate-limit";

function setup(opts: { perMinute?: number; perDay?: number; maxKeys?: number } = {}) {
  let t = 1_000_000;
  const limiter = createRateLimiter({ perMinute: 10, perDay: 60, ...opts, now: () => t });
  return { limiter, advance: (ms: number) => (t += ms) };
}

describe("rate limiter", () => {
  it("allows 10 per minute and blocks the 11th with Retry-After", () => {
    const { limiter, advance } = setup();
    for (let i = 0; i < 10; i++) {
      expect(limiter.check("a")).toEqual({ allowed: true });
      advance(1000);
    }
    const r = limiter.check("a");
    expect(r).toEqual({ allowed: false, retryAfterSeconds: 50, scope: "minute" });
  });

  it("slides: allowed again once the oldest hit leaves the window", () => {
    const { limiter, advance } = setup();
    for (let i = 0; i < 10; i++) limiter.check("a");
    expect(limiter.check("a").allowed).toBe(false);
    advance(59_999);
    expect(limiter.check("a").allowed).toBe(false);
    advance(1);
    expect(limiter.check("a").allowed).toBe(true);
  });

  it("does not record blocked hits", () => {
    const { limiter, advance } = setup({ perMinute: 1 });
    limiter.check("a");
    advance(30_000);
    limiter.check("a"); // blocked
    advance(30_000);
    expect(limiter.check("a").allowed).toBe(true);
  });

  it("retryAfterSeconds is at least 1", () => {
    const { limiter, advance } = setup({ perMinute: 1 });
    limiter.check("a");
    advance(59_999);
    const r = limiter.check("a");
    expect(r).toMatchObject({ allowed: false, retryAfterSeconds: 1 });
  });

  it("enforces 60/day boundary", () => {
    const { limiter, advance } = setup();
    for (let i = 0; i < 60; i++) {
      expect(limiter.check("a")).toEqual({ allowed: true });
      advance(10_000); // 6/min, under minute cap
    }
    const r = limiter.check("a");
    expect(r).toMatchObject({ allowed: false, scope: "day" });
    if (!r.allowed) expect(r.retryAfterSeconds).toBe(86_400 - 600);
    advance(86_400_000 - 600_000);
    expect(limiter.check("a").allowed).toBe(true);
  });

  it("keeps keys independent", () => {
    const { limiter } = setup({ perMinute: 1 });
    expect(limiter.check("a").allowed).toBe(true);
    expect(limiter.check("a").allowed).toBe(false);
    expect(limiter.check("b").allowed).toBe(true);
  });

  it("evicts oldest-inserted key past maxKeys", () => {
    const { limiter } = setup({ perMinute: 1, maxKeys: 2 });
    limiter.check("a");
    limiter.check("b");
    limiter.check("c"); // evicts a
    expect(limiter.check("a").allowed).toBe(true); // fresh again (evicts b)
    expect(limiter.check("c").allowed).toBe(false); // c still tracked
  });

  it("prunes keys idle for over 24h before evicting", () => {
    const { limiter, advance } = setup({ perMinute: 1, maxKeys: 2 });
    limiter.check("a");
    advance(86_400_000);
    limiter.check("b");
    limiter.check("c"); // a is stale and pruned; b survives
    expect(limiter.check("b").allowed).toBe(false);
  });
});
