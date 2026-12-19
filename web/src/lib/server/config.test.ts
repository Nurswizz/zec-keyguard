import assert from "node:assert/strict";
import { test } from "node:test";
import { readConfig } from "#lib/server/config";

const live = {
  ZECD_RPC_URL: "http://127.0.0.1:8232",
  ZECD_RPC_USER: "agent",
  ZECD_RPC_PASSWORD: "secret",
  OVERPAY_TOKEN: "token",
};
const is503 = (pattern: RegExp) => (error: { status?: number; message: string }) =>
  error.status === 503 && pattern.test(error.message);

test("without configuration and without DEMO_MODE it refuses with 503", () => {
  assert.throws(() => readConfig({}), is503(/ZECD_RPC_URL.*OVERPAY_TOKEN/));
  assert.throws(() => readConfig({ ...live, OVERPAY_TOKEN: "" }), is503(/OVERPAY_TOKEN/));
  assert.throws(() => readConfig({ DEMO_MODE: "1" }), is503(/Not configured/));
});

test("demo only when asked for, and never together with a full live configuration", () => {
  assert.equal(readConfig({ DEMO_MODE: "true" }).live, null);
  assert.equal(readConfig({ ...live, OVERPAY_TOKEN: undefined, DEMO_MODE: "true" }).live, null);
  assert.throws(() => readConfig({ ...live, DEMO_MODE: "true" }), is503(/DEMO_MODE/));
});

test("live configuration", () => {
  const config = readConfig({ ...live, REPORT_PRICE_ZEC: "0.005", REPORT_LANGUAGE: "ru" });
  assert.equal(config.live?.rpcUrl, live.ZECD_RPC_URL);
  assert.equal(config.priceZat, 500_000);
  assert.equal(config.language, "ru");
});

test("bad values are refused without echoing secrets", () => {
  assert.throws(() => readConfig({ ...live, REPORT_PRICE_ZEC: "0" }), is503(/REPORT_PRICE_ZEC/));
  assert.throws(() => readConfig({ ...live, REPORT_LANGUAGE: "de" }), is503(/REPORT_LANGUAGE/));
  assert.throws(() => readConfig({ ...live, OVERPAY_MAX_CENTS: "0.5" }), is503(/OVERPAY_MAX_CENTS/));
  assert.throws(
    () => readConfig({ ...live, ZECD_RPC_URL: "http://u:hunter2@127.0.0.1" }),
    (error: Error) => /ZECD_RPC_USER/.test(error.message) && !/hunter2/.test(error.message),
  );
});
