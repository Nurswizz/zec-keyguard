import assert from "node:assert/strict";
import { test } from "node:test";
import { FINDING_KINDS } from "#lib/contract";
import { groupByKind, KIND_INFO, MAX_FINDINGS, parseFindings, SAMPLE_JSON } from "#lib/findings";

const finding = { path: "src/a.rs", line: 3, kind: "seed_phrase", severity: "critical" } as const;
const parse = (value: unknown) => parseFindings(JSON.stringify(value));

test("accepts keyguard output", () => {
  assert.deepEqual(parse([finding]), { ok: true, findings: [finding] });
});

test("accepts an empty array", () => {
  assert.deepEqual(parseFindings(" []\n"), { ok: true, findings: [] });
});

test("keeps only the four contract fields", () => {
  assert.deepEqual(parse([{ ...finding, secret: "abandon" }]), { ok: true, findings: [finding] });
});

test("rejects anything that is not keyguard output", () => {
  const bad = [
    { findings: [finding] },
    [null],
    [{ ...finding, path: "" }],
    [{ ...finding, line: 0 }],
    [{ ...finding, line: "3" }],
    [{ ...finding, kind: "password" }],
    [{ ...finding, kind: "toString" }],
    [{ ...finding, severity: "low" }],
  ];
  for (const value of bad) assert.equal(parse(value).ok, false, JSON.stringify(value));
});

test("an error never repeats the pasted text", () => {
  const secret = "abandon abandon art";
  for (const text of [secret, `["${secret}"]`, JSON.stringify([{ ...finding, kind: secret }])]) {
    const result = parseFindings(text);
    assert.ok(!result.ok && !result.error.includes("abandon"));
  }
});

test("rejects more findings than one report covers", () => {
  assert.equal(parse(Array(MAX_FINDINGS).fill(finding)).ok, true);
  const result = parse(Array(MAX_FINDINGS + 1).fill(finding));
  assert.ok(!result.ok && result.error.includes(String(MAX_FINDINGS)));
});

test("groups by kind, spending keys first", () => {
  const view = { ...finding, kind: "sapling_viewing_key", severity: "high" } as const;
  assert.deepEqual(groupByKind([view, finding, view]), [
    { kind: "seed_phrase", findings: [finding] },
    { kind: "sapling_viewing_key", findings: [view, view] },
  ]);
});

test("every kind is explained and the sample is valid", () => {
  assert.deepEqual(Object.keys(KIND_INFO).sort(), [...FINDING_KINDS].sort());
  assert.equal(parseFindings(SAMPLE_JSON).ok, true);
});
