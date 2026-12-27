import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeMarkdown, parseMarkdown } from "./markdown.ts";

describe("normalizeMarkdown", () => {
  it("removes backslash escapes before Markdown markers", () => {
    assert.equal(normalizeMarkdown("\\*\\*Executive Summary\\*\\*\n\\* GMV fell"), "**Executive Summary**\n* GMV fell");
  });

  it("normalizes Windows line endings", () => {
    assert.equal(normalizeMarkdown("line one\r\nline two"), "line one\nline two");
  });
});

describe("parseMarkdown", () => {
  it("parses the six report headings as headings", () => {
    const blocks = parseMarkdown(
      [
        "## Executive Summary",
        "GMV fell.",
        "## Observed Data",
        "- GMV fell from $100 to $80.",
        "## Main Contributors",
        "## Possible Explanations",
        "## Recommended Investigation",
        "## Data Limitations",
      ].join("\n"),
    );
    const headings = blocks.filter((block) => block.type === "heading");
    assert.deepEqual(
      headings.map((block) => (block.type === "heading" ? block.content.map((part) => part.text).join("") : "")),
      [
        "Executive Summary",
        "Observed Data",
        "Main Contributors",
        "Possible Explanations",
        "Recommended Investigation",
        "Data Limitations",
      ],
    );
  });

  it("recognizes bold-only lines and escaped headings as headings", () => {
    const blocks = parseMarkdown("\\*\\*Observed Data\\*\\*\n\n**Possible Explanations:**");
    assert.deepEqual(
      blocks.map((block) => block.type),
      ["heading", "heading"],
    );
    assert.equal(blocks[0].type === "heading" ? blocks[0].content[0].text : "", "Observed Data");
    assert.equal(blocks[1].type === "heading" ? blocks[1].content[0].text : "", "Possible Explanations");
  });

  it("parses bullets, escaped bullets and inline emphasis", () => {
    const blocks = parseMarkdown(
      [
        "\\* Orders **fell 20%** from 10 to 8.",
        "* Revenue was *lower* in category-1 (`electronics`).",
        "- Third point",
      ].join("\n"),
    );
    assert.equal(blocks.length, 1);
    const list = blocks[0];
    assert.equal(list.type, "list");
    if (list.type !== "list") return;
    assert.equal(list.ordered, false);
    assert.equal(list.items.length, 3);
    assert.equal(list.items[0][0].type, "text");
    assert.equal(list.items[0][0].text, "Orders ");
    assert.deepEqual(list.items[0][1], { type: "strong", text: "fell 20%" });
    assert.equal(list.items[0].at(-1)?.text, " from 10 to 8.");
    assert.ok(list.items[1].some((part) => part.type === "em" && part.text === "lower"));
    assert.ok(list.items[1].some((part) => part.type === "code" && part.text === "electronics"));
  });

  it("keeps literal asterisks out of the rendered text when markers are escaped", () => {
    const blocks = parseMarkdown("\\*\\*Executive Summary\\*\\*\n\n\\* GMV fell.");
    const serialized = JSON.stringify(blocks);
    assert.ok(!serialized.includes("\\\\"));
    assert.equal(blocks[0].type, "heading");
    assert.equal(blocks[1]?.type, "list");
  });

  it("joins wrapped paragraph lines and supports numbered lists", () => {
    const blocks = parseMarkdown("First line\nsecond line.\n\n1. Check assortment\n2. Check delivery");
    assert.equal(blocks.length, 2);
    assert.equal(blocks[0].type, "paragraph");
    if (blocks[0].type === "paragraph") {
      assert.equal(blocks[0].content.map((part) => part.text).join(""), "First line second line.");
    }
    const list = blocks[1];
    assert.equal(list.type, "list");
    if (list.type === "list") {
      assert.equal(list.ordered, true);
      assert.equal(list.items.length, 2);
    }
  });

  it("returns no blocks for empty input", () => {
    assert.deepEqual(parseMarkdown("   "), []);
  });
});
