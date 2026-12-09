import { describe, expect, it } from "vitest";

import { SERVICES, bookingSchema, parseBooking, requestBookingTool } from "./booking";

const valid = {
  name: "Juan Dela Cruz",
  phone: "0917 123 4567",
  email: "juan@example.com",
  service: "Cleaning",
  preferred_datetime: "next Tuesday morning",
  start_local: null as string | null,
  notes: "first visit",
};

describe("parseBooking", () => {
  it("accepts a valid booking", () => {
    const r = parseBooking(valid);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.booking).toEqual(valid);
  });

  it("accepts phone only or email only", () => {
    expect(parseBooking({ ...valid, email: null }).ok).toBe(true);
    expect(parseBooking({ ...valid, phone: null }).ok).toBe(true);
  });

  it("rejects when both contacts are missing", () => {
    const r = parseBooking({ ...valid, phone: null, email: null });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(" ")).toMatch(/phone number or an email/);
  });

  it("treats blank strings as null (and so rejects blank-only contacts)", () => {
    const r = parseBooking({ ...valid, phone: "  ", email: "" });
    expect(r.ok).toBe(false);
    const ok = parseBooking({ ...valid, email: "   ", notes: "" });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.booking.email).toBeNull();
      expect(ok.booking.notes).toBeNull();
    }
  });

  it("rejects a bad email", () => {
    const r = parseBooking({ ...valid, email: "not-an-email" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(" ")).toMatch(/email/);
  });

  it.each(["abc", "123", "0917-abc-1234", "1234567890123456", "++63917123456"])("rejects bad phone %s", (phone) => {
    expect(parseBooking({ ...valid, phone }).ok).toBe(false);
  });

  it.each(["+63 917 123 4567", "(032) 123-4567", "0917.123.4567"])("accepts phone %s", (phone) => {
    expect(parseBooking({ ...valid, phone }).ok).toBe(true);
  });

  it("accepts a well-formed start_local and rejects a bad one", () => {
    expect(parseBooking({ ...valid, start_local: "2026-12-14T10:30" }).ok).toBe(true);
    expect(parseBooking({ ...valid, start_local: "tomorrow 10am" }).ok).toBe(false);
    expect(parseBooking({ ...valid, start_local: "" }).ok).toBe(true);
  });

  it("requires start_local to be present (nullable, not optional)", () => {
    const { start_local: _s, ...rest } = valid;
    void _s;
    expect(parseBooking(rest).ok).toBe(false);
  });

  it("rejects extra keys", () => {
    expect(parseBooking({ ...valid, admin: true }).ok).toBe(false);
  });

  it("rejects missing required fields", () => {
    const { service: _s, ...rest } = valid;
    void _s;
    expect(parseBooking(rest).ok).toBe(false);
  });

  it("enforces length limits", () => {
    expect(parseBooking({ ...valid, name: "A" }).ok).toBe(false);
    expect(parseBooking({ ...valid, name: "A".repeat(81) }).ok).toBe(false);
    expect(parseBooking({ ...valid, name: "A".repeat(80) }).ok).toBe(true);
    expect(parseBooking({ ...valid, preferred_datetime: "x".repeat(81) }).ok).toBe(false);
    expect(parseBooking({ ...valid, notes: "n".repeat(301) }).ok).toBe(false);
    expect(parseBooking({ ...valid, notes: "n".repeat(300) }).ok).toBe(true);
    expect(parseBooking({ ...valid, service: "s".repeat(61) }).ok).toBe(false);
    expect(parseBooking({ ...valid, email: `${"a".repeat(250)}@example.com` }).ok).toBe(false);
    expect(parseBooking({ ...valid, phone: "1".repeat(26) }).ok).toBe(false);
  });

  it.each([null, undefined, "string", 42, [], [valid]])("rejects non-object input %j", (input) => {
    expect(parseBooking(input).ok).toBe(false);
  });

  it("does not echo input values in error strings", () => {
    const r = parseBooking({ ...valid, email: "secret-value-not-an-email" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(" ")).not.toContain("secret-value");
  });

  it("trims whitespace", () => {
    const r = parseBooking({ ...valid, name: "  Ana Cruz  " });
    expect(r.ok && r.booking.name).toBe("Ana Cruz");
  });

  it("bookingSchema is exported and strict", () => {
    expect(bookingSchema.safeParse({ ...valid, x: 1 }).success).toBe(false);
  });
});

describe("requestBookingTool", () => {
  const schema = requestBookingTool.input_schema as unknown as {
    properties: Record<string, unknown>;
    required: string[];
    additionalProperties: boolean;
  };

  it("is a strict tool with a closed schema", () => {
    expect(requestBookingTool.name).toBe("request_booking");
    expect((requestBookingTool as { strict?: boolean }).strict).toBe(true);
    expect(schema.additionalProperties).toBe(false);
  });

  it("requires every property", () => {
    expect([...schema.required].sort()).toEqual(Object.keys(schema.properties).sort());
  });

  it("has a nullable start_local that is required", () => {
    expect(schema.required).toContain("start_local");
    const p = schema.properties.start_local as { anyOf: { type: string }[] };
    expect(p.anyOf.map((x) => x.type).sort()).toEqual(["null", "string"]);
  });

  it("limits service to the known list", () => {
    const service = schema.properties.service as { enum: string[] };
    expect(service.enum).toEqual([...SERVICES]);
  });
});
