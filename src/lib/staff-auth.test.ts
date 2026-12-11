import { afterEach, describe, expect, it, vi } from "vitest";

import { checkPassword, createSessionToken, DEMO_STAFF_PASSWORD, isValidSession, usingDemoPassword } from "@/lib/staff-auth";

afterEach(() => vi.unstubAllEnvs());

describe("staff password", () => {
  it("uses the demo password unless STAFF_PASSWORD is set", () => {
    vi.stubEnv("STAFF_PASSWORD", "");
    expect(usingDemoPassword()).toBe(true);
    expect(checkPassword(DEMO_STAFF_PASSWORD)).toBe(true);
    expect(checkPassword(` ${DEMO_STAFF_PASSWORD} `)).toBe(true);
    vi.stubEnv("STAFF_PASSWORD", "clinic-secret");
    expect(usingDemoPassword()).toBe(false);
    expect(checkPassword(DEMO_STAFF_PASSWORD)).toBe(false);
    expect(checkPassword("clinic-secret")).toBe(true);
  });

  it("rejects wrong, empty and non-string input", () => {
    expect(checkPassword("nope")).toBe(false);
    expect(checkPassword("")).toBe(false);
    expect(checkPassword(undefined)).toBe(false);
    expect(checkPassword("x".repeat(500))).toBe(false);
  });
});

describe("session token", () => {
  const now = 1_800_000_000_000;

  it("is valid until it expires (8 hours)", () => {
    const t = createSessionToken(now);
    expect(isValidSession(t, now + 1000)).toBe(true);
    expect(isValidSession(t, now + 8 * 3_600_000 + 1)).toBe(false);
  });

  it("rejects tampered, malformed and missing tokens", () => {
    const t = createSessionToken(now);
    const [exp, sig] = t.split(".");
    expect(isValidSession(`${Number(exp) + 999_999}.${sig}`, now)).toBe(false);
    expect(isValidSession(`${exp}.AAAA`, now)).toBe(false);
    expect(isValidSession("garbage", now)).toBe(false);
    expect(isValidSession(undefined, now)).toBe(false);
  });

  it("a different session secret invalidates old tokens", () => {
    const t = createSessionToken(now);
    vi.stubEnv("STAFF_SESSION_SECRET", "rotated");
    expect(isValidSession(t, now + 1000)).toBe(false);
  });
});
