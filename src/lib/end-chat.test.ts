import { describe, expect, it } from "vitest";

import {
  CLOSING_LINES,
  closingLanguage,
  closingLineInHistory,
  createEndedRegistry,
  endChatTool,
  parseEndChat,
} from "./end-chat";

describe("endChatTool", () => {
  const schema = endChatTool.input_schema as unknown as {
    properties: Record<string, { type: string; enum?: string[] }>;
    required: string[];
    additionalProperties: boolean;
  };

  it("is a strict tool with a closed schema and every property required", () => {
    expect((endChatTool as { strict?: boolean }).strict).toBe(true);
    expect(schema.additionalProperties).toBe(false);
    expect([...schema.required].sort()).toEqual(Object.keys(schema.properties).sort());
  });

  it("uses enums for reason and language", () => {
    expect(schema.properties.reason).toMatchObject({ type: "string", enum: ["off_topic", "abuse", "spam"] });
    expect(schema.properties.language).toMatchObject({ type: "string", enum: ["en", "ceb", "tl"] });
  });
});

describe("closing lines", () => {
  it("English line is the owner-approved text", () => {
    expect(CLOSING_LINES.en).toBe(
      "I can only help with Bayside Dental Studio questions, so I'll stop here. If you'd like to visit or ask about our services, just start a new chat or call 0917-000-0000.",
    );
  });

  it("all lines give the clinic phone and never end with a question", () => {
    for (const line of Object.values(CLOSING_LINES)) {
      expect(line).toContain("0917-000-0000");
      expect(line.trim().endsWith("?")).toBe(false);
      expect(line.toLowerCase()).not.toContain("demo");
    }
  });

  it("closingLanguage matches whole lines only (trimmed)", () => {
    expect(closingLanguage(`  ${CLOSING_LINES.tl} `)).toBe("tl");
    expect(closingLanguage(CLOSING_LINES.en + " Thanks")).toBeNull();
    expect(closingLanguage("hello")).toBeNull();
  });

  it("closingLineInHistory only counts assistant messages", () => {
    expect(closingLineInHistory([{ role: "user", content: CLOSING_LINES.en }])).toBeNull();
    expect(
      closingLineInHistory([
        { role: "user", content: "hi" },
        { role: "assistant", content: CLOSING_LINES.ceb },
        { role: "user", content: "again" },
      ]),
    ).toBe("ceb");
  });
});

describe("parseEndChat", () => {
  it("passes valid input through", () => {
    expect(parseEndChat({ reason: "spam", language: "tl" })).toEqual({ reason: "spam", language: "tl" });
  });
  it("falls back on junk", () => {
    expect(parseEndChat(null)).toEqual({ reason: "unknown", language: "en" });
    expect(parseEndChat({ reason: "x", language: "fr" })).toEqual({ reason: "unknown", language: "en" });
  });
});

describe("createEndedRegistry", () => {
  it("flags a key for the TTL, then forgets it", () => {
    let t = 0;
    const r = createEndedRegistry({ ttlMs: 30 * 60_000, now: () => t });
    expect(r.check("a")).toBeNull();
    r.mark("a", "ceb");
    t = 30 * 60_000 - 1;
    expect(r.check("a")).toBe("ceb");
    expect(r.check("b")).toBeNull();
    t = 30 * 60_000;
    expect(r.check("a")).toBeNull();
    expect(r.size()).toBe(0);
  });

  it("stays bounded: drops expired keys first, then the oldest", () => {
    let t = 0;
    const r = createEndedRegistry({ ttlMs: 100, maxKeys: 2, now: () => t });
    r.mark("a", "en");
    t = 50;
    r.mark("b", "en");
    t = 120; // a expired, b still live
    r.mark("c", "en");
    expect(r.size()).toBe(2);
    expect(r.check("b")).toBe("en");
    expect(r.check("c")).toBe("en");
    r.mark("d", "en"); // both live: evict the oldest (b)
    expect(r.size()).toBe(2);
    expect(r.check("b")).toBeNull();
    expect(r.check("d")).toBe("en");
  });
});
