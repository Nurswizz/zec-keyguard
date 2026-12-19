import assert from "node:assert/strict";
import { test } from "node:test";
import { clientKey, createRateLimit } from "#lib/server/rate-limit";

test("refuses with 429 over the limit and recovers in the next minute", () => {
  const clock = { now: 0 };
  const check = createRateLimit(2, () => clock.now);
  check("a");
  check("a");
  assert.throws(() => check("a"), { status: 429 });
  check("b");
  clock.now += 60_000;
  check("a");
});

test("forwarded headers count only behind a configured proxy, and only its own entry", () => {
  const headers = new Headers({ "x-forwarded-for": "1.1.1.1, 2.2.2.2" });
  assert.equal(clientKey(headers, false), clientKey(new Headers(), false));
  assert.equal(clientKey(headers, true), "2.2.2.2");
});
