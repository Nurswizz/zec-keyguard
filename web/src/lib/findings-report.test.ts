import assert from "node:assert/strict";
import { test } from "node:test";
import { parseInline, parseReport } from "#lib/findings-report";

test("splits headings, paragraphs, lists and code", () => {
  const report = "# Title\n\nOne\ntwo\n\n- a\n- b\n  more b\n\n3. c\n4) d\n\n```sh\n# not a heading\n```\n";
  assert.deepEqual(parseReport(report), [
    { type: "heading", level: 1, text: "Title" },
    { type: "paragraph", text: "One two" },
    { type: "list", start: null, items: ["a", "b more b"] },
    { type: "list", start: 3, items: ["c", "d"] },
    { type: "code", text: "# not a heading" },
  ]);
});

test("a bullet list inside numbered steps keeps the numbering", () => {
  assert.deepEqual(parseReport("1. a\n   - x\n2. b"), [
    { type: "list", start: 1, items: ["a"] },
    { type: "list", start: null, items: ["x"] },
    { type: "list", start: 2, items: ["b"] },
  ]);
});

test("an unclosed code fence keeps its content, a rule is dropped", () => {
  assert.deepEqual(parseReport("---\n```\na\n\nb"), [{ type: "code", text: "a\n\nb" }]);
});

test("html stays plain text", () => {
  assert.deepEqual(parseReport("<img src=x onerror=alert(1)>"), [
    { type: "paragraph", text: "<img src=x onerror=alert(1)>" },
  ]);
});

test("splits bold and inline code", () => {
  assert.deepEqual(parseInline("run `git **x**` **now** ok"), [
    { type: "text", text: "run " },
    { type: "code", text: "git **x**" },
    { type: "text", text: " " },
    { type: "strong", text: "now" },
    { type: "text", text: " ok" },
  ]);
});

test("underscores mark emphasis only around whole words", () => {
  assert.deepEqual(parseInline("_Demo: a template._ seed_phrase and my_file_name"), [
    { type: "em", text: "Demo: a template." },
    { type: "text", text: " seed_phrase and my_file_name" },
  ]);
});

test("a code block inside a list loses the list's indent but keeps its own", () => {
  assert.deepEqual(parseReport("1. Run:\n\n   ```\n   a\n     b\n   ```\n2. Next"), [
    { type: "list", start: 1, items: ["Run:"] },
    { type: "code", text: "a\n  b" },
    { type: "list", start: 2, items: ["Next"] },
  ]);
});
