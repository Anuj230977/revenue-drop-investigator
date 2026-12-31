import { Fragment, type ReactNode } from "react";
import { parseMarkdown, type MarkdownInline } from "@/lib/revenue/markdown";

function renderInline(parts: MarkdownInline[], keyPrefix: string): ReactNode[] {
  return parts.map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    if (part.type === "strong") {
      return (
        <strong key={key} className="font-semibold text-ink">
          {part.text}
        </strong>
      );
    }
    if (part.type === "em") {
      return <em key={key}>{part.text}</em>;
    }
    if (part.type === "code") {
      return (
        <code key={key} className="rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-[12px] text-accent-strong">
          {part.text}
        </code>
      );
    }
    return <Fragment key={key}>{part.text}</Fragment>;
  });
}

function headingClass(level: number): string {
  if (level <= 2) {
    return "serif border-b border-line pb-1.5 text-[1.15rem] leading-snug text-ink first:mt-0 [&:not(:first-child)]:mt-5";
  }
  if (level === 3) return "mt-4 text-[15px] font-semibold text-ink first:mt-0";
  return "mt-3 text-sm font-semibold text-ink first:mt-0";
}

/** Render the AI Analyst's Markdown report without injecting raw HTML. */
export function MarkdownReport({ text }: { text: string }) {
  const blocks = parseMarkdown(text);
  if (!blocks.length) return null;

  return (
    <div className="flex flex-col gap-2.5 text-[14px] leading-6 text-ink/90">
      {blocks.map((block, blockIndex) => {
        const key = `block-${blockIndex}`;
        if (block.type === "heading") {
          if (block.level <= 2) {
            return (
              <h3 key={key} className={headingClass(block.level)}>
                {renderInline(block.content, key)}
              </h3>
            );
          }
          if (block.level === 3) {
            return (
              <h4 key={key} className={headingClass(block.level)}>
                {renderInline(block.content, key)}
              </h4>
            );
          }
          return (
            <h5 key={key} className={headingClass(block.level)}>
              {renderInline(block.content, key)}
            </h5>
          );
        }
        if (block.type === "list") {
          const ListTag = block.ordered ? "ol" : "ul";
          return (
            <ListTag
              key={key}
              className={`space-y-1.5 pl-5 text-sm leading-6 marker:text-accent ${
                block.ordered ? "list-decimal" : "list-disc"
              }`}
            >
              {block.items.map((item, itemIndex) => (
                <li key={`${key}-${itemIndex}`}>{renderInline(item, `${key}-${itemIndex}`)}</li>
              ))}
            </ListTag>
          );
        }
        return (
          <p key={key} className="text-sm leading-6">
            {renderInline(block.content, key)}
          </p>
        );
      })}
    </div>
  );
}
