export type InlineSegment = { bold: boolean; text: string };

export type Block =
  | { type: "paragraph"; lines: InlineSegment[][] }
  | { type: "list"; items: InlineSegment[][] };

/** Split a line into plain and **bold** segments. Unmatched ** stays literal. */
export function parseInline(line: string): InlineSegment[] {
  const out: InlineSegment[] = [];
  const re = /\*\*([^*\n]+?)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) out.push({ bold: false, text: line.slice(last, m.index) });
    out.push({ bold: true, text: m[1] });
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push({ bold: false, text: line.slice(last) });
  return out;
}

const BULLET = /^\s*- +(.*)$/;

/** Turn untrusted text into simple blocks: paragraphs (with line breaks) and "- " bullet lists. */
export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const bullet = BULLET.exec(raw);
    const prev = blocks[blocks.length - 1];
    if (bullet) {
      const item = parseInline(bullet[1]);
      if (prev?.type === "list") prev.items.push(item);
      else blocks.push({ type: "list", items: [item] });
    } else if (raw.trim() === "") {
      // blank line ends the current paragraph
      if (prev?.type === "paragraph") blocks.push({ type: "paragraph", lines: [] });
    } else {
      const line = parseInline(raw);
      if (prev?.type === "paragraph") prev.lines.push(line);
      else blocks.push({ type: "paragraph", lines: [line] });
    }
  }
  return blocks.filter((b) => (b.type === "list" ? b.items.length : b.lines.length) > 0);
}
