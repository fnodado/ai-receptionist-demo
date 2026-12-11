import { describe, expect, it } from "vitest";

import { buildRow, findMatch, normalizeMobile, parseFreeCheckup, SHEET_HEADERS } from "./free-checkup";

const valid = {
  fullName: "  Maria   Santos ",
  mobile: "+63 917-123-4567",
  email: " Maria@Example.com ",
  slot: "2026-12-14T10:00",
  note: "",
  privacyConsent: true,
  marketingOptIn: false,
};

const form = () => {
  const r = parseFreeCheckup(valid);
  if (!r.ok) throw new Error(r.errors.join());
  return r.form;
};

// Sheet row: [received, ref, name, mobile, email, ...]
const row = (name: string, mobile: string, email: string) => ["2026-12-01 10:00", "SDC-X", name, mobile, email];

describe("normalizeMobile", () => {
  it.each([
    ["09171234567", "09171234567"],
    ["0917 123 4567", "09171234567"],
    ["+639171234567", "09171234567"],
    ["639171234567", "09171234567"],
    ["9171234567", "09171234567"],
  ])("%s -> %s", (input, out) => expect(normalizeMobile(input)).toBe(out));

  it.each(["12", "0817123456", "021234567", "abc"])("rejects %s", (input) => expect(normalizeMobile(input)).toBeNull());
});

describe("parseFreeCheckup", () => {
  it("normalises a valid form", () => {
    expect(form()).toMatchObject({ fullName: "Maria   Santos", mobile: "09171234567", email: "maria@example.com" });
  });

  it("requires privacy consent", () => {
    const r = parseFreeCheckup({ ...valid, privacyConsent: false });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join()).toMatch(/privacy consent/);
  });

  it.each([
    ["fullName", ""],
    ["mobile", "12"],
    ["email", "not-an-email"],
    ["slot", ""],
    ["slot", "Saturday morning"],
    ["slot", "2026-12-14 10:00"],
  ])("rejects bad %s", (field, value) => {
    expect(parseFreeCheckup({ ...valid, [field]: value }).ok).toBe(false);
  });

  it("marketing opt-in defaults to false", () => {
    const rest: Partial<typeof valid> = { ...valid };
    delete rest.marketingOptIn;
    const r = parseFreeCheckup(rest);
    expect(r.ok && r.form.marketingOptIn).toBe(false);
  });
});

describe("findMatch (same mobile OR same email blocks; same name only flags)", () => {
  it("blocks on the same mobile in another format", () => {
    expect(findMatch([row("Other", "+63 917 123 4567", "x@y.com")], form()).blocked).toBe(true);
  });
  it("blocks on the same email, case-insensitive", () => {
    expect(findMatch([row("Other", "09999999999", "MARIA@example.com")], form()).blocked).toBe(true);
  });
  it("same name only: not blocked, flagged", () => {
    expect(findMatch([row("maria santos", "09999999999", "x@y.com")], form())).toEqual({ blocked: false, sameName: true });
  });
  it("no match", () => {
    expect(findMatch([row("Ana Reyes", "09999999999", "ana@y.com")], form())).toEqual({ blocked: false, sameName: false });
  });
});

describe("buildRow", () => {
  it("matches the header columns and records consent with Manila time", () => {
    const r = buildRow({ ...form(), marketingOptIn: true }, "SDC-ABC123", true, new Date("2026-12-12T05:30:00Z"));
    expect(r).toHaveLength(SHEET_HEADERS.length);
    expect(r[0]).toBe("2026-12-12 13:30");
    expect(r[1]).toBe("SDC-ABC123");
    expect(r[5]).toBe("Mon 14 Dec 2026, 10:00 AM");
    expect(r[7]).toBe("Yes (v1, 2026-12-12 13:30)");
    expect(r[8]).toBe("Yes");
    expect(r[9]).toMatch(/check/);
    expect(r.at(-1)).toBe("New");
  });
});
