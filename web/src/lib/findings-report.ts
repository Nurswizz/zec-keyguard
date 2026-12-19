// A small Markdown subset. Anything outside it, HTML included, stays plain text.

export type ReportBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "code"; text: string }
  /** `start` is the first number of an ordered list, null for bullets. */
  | { type: "list"; start: number | null; items: string[] };

export interface InlinePart {
  type: "text" | "code" | "strong" | "em";
  text: string;
}

export function parseReport(markdown: string): ReportBlock[] {
  const blocks: ReportBlock[] = [];
  const lines = markdown.split(/\r?\n/);
  let open: ReportBlock | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    const item = line.match(/^(?:[-*+]|(\d+)[.)])\s+(.+)$/);

    if (line.startsWith("```")) {
      const code: string[] = [];
      const indent = new RegExp(`^\\s{0,${lines[i].search(/\S/)}}`);
      while (++i < lines.length && !lines[i].trim().startsWith("```")) code.push(lines[i].replace(indent, ""));
      blocks.push({ type: "code", text: code.join("\n").trimEnd() });
      open = null;
    } else if (line === "" || /^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      open = null;
    } else if (heading) {
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2] });
      open = null;
    } else if (item) {
      const start = item[1] ? Number(item[1]) : null;
      if (open?.type === "list" && (open.start === null) === (start === null)) {
        open.items.push(item[2]);
      } else {
        open = { type: "list", start, items: [item[2]] };
        blocks.push(open);
      }
    } else if (open?.type === "list") {
      open.items[open.items.length - 1] += ` ${line}`;
    } else if (open?.type === "paragraph") {
      open.text += ` ${line}`;
    } else {
      open = { type: "paragraph", text: line };
      blocks.push(open);
    }
  }
  return blocks;
}

export function parseInline(text: string): InlinePart[] {
  return text
    .split(/(`[^`]+`|\*\*.+?\*\*|(?<!\w)_[^_]+_(?!\w))/)
    .filter(Boolean)
    .map((part) => {
      if (/^`[^`]+`$/.test(part)) return { type: "code", text: part.slice(1, -1) };
      if (/^\*\*.+\*\*$/.test(part)) return { type: "strong", text: part.slice(2, -2) };
      if (/^_[^_]+_$/.test(part)) return { type: "em", text: part.slice(1, -1) };
      return { type: "text", text: part };
    });
}
