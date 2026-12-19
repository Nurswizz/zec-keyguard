import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { FakeOverpay } from "@overpay/sdk/testing";
import { createOverpayAccount } from "#lib/server/overpay";

const PATH = "/api/v1/merchant_credits/allowance_address";
const ADDRESS = `u1${"a7pq".repeat(35)}`;

async function ask(t: TestContext, data: object, headers = {}, status = 200) {
  const overpay = await FakeOverpay.start();
  t.after(() => overpay.stop());
  overpay.stub("GET", PATH, { status, headers, body: { data: { coin: "zcash", address: ADDRESS, balance_cents: 12.5, ...data } } });
  const answer = createOverpayAccount("token", overpay.url)();
  return { overpay, answer };
}

test("reads the allowance address and the credits", async (t) => {
  const { overpay, answer } = await ask(t, {});
  assert.deepEqual(await answer, { address: ADDRESS, balanceCents: 12.5 });
  assert.equal(overpay.lastRequest?.headers.authorization, "Bearer token");
});

test("refuses anything that is not a mainnet unified address or a balance", async (t) => {
  const bad = [
    { address: undefined },
    { address: "u1short" },
    { address: ADDRESS.replace("u1", "utest1") },
    { address: `t1${"a".repeat(33)}` },
    { address: `${ADDRESS}b` }, // b, i, o and 1 are not in the alphabet
    { coin: "bitcoin" },
    { balance_cents: "12" },
  ];
  for (const data of bad) await assert.rejects((await ask(t, data)).answer, JSON.stringify(data));
});

test("never follows a redirect and refuses an error answer", async (t) => {
  await assert.rejects((await ask(t, {}, { location: "https://example.com/" }, 302)).answer);
  await assert.rejects((await ask(t, {}, {}, 401)).answer);
});
