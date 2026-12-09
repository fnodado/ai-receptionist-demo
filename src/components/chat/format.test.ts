import { describe, expect, it } from "vitest";
import { parseBlocks, parseInline } from "./format";

describe("parseInline", () => {
  it("splits bold segments", () => {
    expect(parseInline("a **b** c")).toEqual([
      { bold: false, text: "a " },
      { bold: true, text: "b" },
      { bold: false, text: " c" },
    ]);
  });
  it("keeps unmatched markers literal", () => {
    expect(parseInline("a **b")).toEqual([{ bold: false, text: "a **b" }]);
  });
  it("never interprets HTML", () => {
    expect(parseInline("<img src=x onerror=1>")).toEqual([
      { bold: false, text: "<img src=x onerror=1>" },
    ]);
  });
});

describe("parseBlocks", () => {
  it("groups bullets and paragraphs", () => {
    const blocks = parseBlocks("Prices:\n- Cleaning **PHP 800**\n- Filling\n\nThanks\nbye");
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "list", "paragraph"]);
    expect(blocks[1].type === "list" && blocks[1].items).toHaveLength(2);
    expect(blocks[2].type === "paragraph" && blocks[2].lines).toHaveLength(2);
  });
  it("handles CRLF and empty input", () => {
    expect(parseBlocks("")).toEqual([]);
    expect(parseBlocks("a\r\nb")).toHaveLength(1);
  });
});
