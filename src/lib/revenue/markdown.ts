/**
 * Small, dependency-free Markdown parser for AI Analyst reports.
 *
 * The model is asked for concise reports with headings, short paragraphs and
 * bullet lists. This parser intentionally supports only that subset, and
 * renders it through React elements (never raw HTML).
 */

export type MarkdownInline =
  | { type: "text"; text: string }
  | { type: "strong"; text: string }
  | { type: "em"; text: string }
  | { type: "code"; text: string };

export type MarkdownBlock =
  | { type: "heading"; level: number; content: MarkdownInline[] }
  | { type: "paragraph"; content: MarkdownInline[] }
  | { type: "list"; ordered: boolean; items: MarkdownInline[][] };

const BACKSLASH_ESCAPE = /\\([\\`*_{}[\]()#+\-.!|>~])/g;
const HEADING = /^(#{1,6})\s*(.+?)\s*#*\s*$/;
const BOLD_HEADING = /^\*\*([^*]+?)\*\*\s*:?\s*$/;
const UNORDERED_ITEM = /^\s*[-*+•]\s+(.*)$/;
const ORDERED_ITEM = /^\s*\d+[.)]\s+(.*)$/;
const HORIZONTAL_RULE = /^\s*(?:\*{3,}|-{3,}|_{3,})\s*$/;
const INLINE_TOKEN = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g;

/**
 * Models occasionally escape Markdown markers (for example `\*\*` or `\*`).
 * Normalize those escapes before parsing so reports render as formatting
 * instead of showing literal backslashes.
 */
export function normalizeMarkdown(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(BACKSLASH_ESCAPE, "$1").trim();
}

function parseInline(text: string): MarkdownInline[] {
  const result: MarkdownInline[] = [];
  let last = 0;
  INLINE_TOKEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_TOKEN.exec(text)) !== null) {
    if (match.index > last) {
      result.push({ type: "text", text: text.slice(last, match.index) });
    }
    const token = match[0];
    if (token.startsWith("**")) {
      result.push({ type: "strong", text: token.slice(2, -2) });
    } else if (token.startsWith("`")) {
      result.push({ type: "code", text: token.slice(1, -1) });
    } else {
      result.push({ type: "em", text: token.slice(1, -1) });
    }
    last = match.index + token.length;
  }
  if (last < text.length) {
    result.push({ type: "text", text: text.slice(last) });
  }
  return result.length ? result : [{ type: "text", text: "" }];
}

function headingFromLine(line: string): MarkdownBlock | null {
  const atx = HEADING.exec(line);
  if (atx) {
    return {
      type: "heading",
      level: Math.min(atx[1].length, 6),
      content: parseInline(atx[2].trim()),
    };
  }
  const bold = BOLD_HEADING.exec(line);
  if (bold) {
    return {
      type: "heading",
      level: 2,
      content: parseInline(bold[1].trim().replace(/:\s*$/, "")),
    };
  }
  return null;
}

function isBlockStart(line: string): boolean {
  return (
    HORIZONTAL_RULE.test(line) ||
    headingFromLine(line) !== null ||
    UNORDERED_ITEM.test(line) ||
    ORDERED_ITEM.test(line)
  );
}

export function parseMarkdown(source: string): MarkdownBlock[] {
  const normalized = normalizeMarkdown(source);
  if (!normalized) return [];
  const lines = normalized.split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const rawLine = lines[index];
    const line = rawLine.trim();
    if (!line) {
      index += 1;
      continue;
    }

    if (HORIZONTAL_RULE.test(line)) {
      index += 1;
      continue;
    }

    const heading = headingFromLine(line);
    if (heading) {
      blocks.push(heading);
      index += 1;
      continue;
    }

    if (UNORDERED_ITEM.test(rawLine)) {
      const items: MarkdownInline[][] = [];
      while (index < lines.length && UNORDERED_ITEM.test(lines[index])) {
        const item = UNORDERED_ITEM.exec(lines[index]);
        if (item) items.push(parseInline(item[1].trim()));
        index += 1;
      }
      blocks.push({ type: "list", ordered: false, items });
      continue;
    }

    if (ORDERED_ITEM.test(rawLine)) {
      const items: MarkdownInline[][] = [];
      while (index < lines.length && ORDERED_ITEM.test(lines[index])) {
        const item = ORDERED_ITEM.exec(lines[index]);
        if (item) items.push(parseInline(item[1].trim()));
        index += 1;
      }
      blocks.push({ type: "list", ordered: true, items });
      continue;
    }

    const paragraph: string[] = [line];
    index += 1;
    while (index < lines.length) {
      const nextRaw = lines[index];
      const next = nextRaw.trim();
      if (!next || isBlockStart(next)) break;
      paragraph.push(next);
      index += 1;
    }
    blocks.push({ type: "paragraph", content: parseInline(paragraph.join(" ")) });
  }

  return blocks;
}
