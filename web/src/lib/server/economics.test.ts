import assert from "node:assert/strict";
import { test } from "node:test";
import { createEconomics } from "#lib/server/economics";
import { openStore } from "#lib/server/store";

function setup(demo = false) {
  const store = openStore(":memory:");
  const clock = { now: 1_000 };
  const calls = { account: 0, reconcile: 0 };
  const economics = createEconomics({
    store,
    demo,
    autoTopUp: true,
    now: () => clock.now,
    account: async () => (calls.account++, { address: "u1secret", balanceCents: 250.5 }),
    reconcile: async () => void calls.reconcile++,
  });
  return { store, clock, calls, economics };
}

function sell(store: ReturnType<typeof openStore>, index: string, zat: number, cents: number) {
  store.insertOrder({
    id: `order-${index}`, address: `u1${index}`, diversifier_index: index, price_zat: zat,
    findings: "[]", created_at: 0, purchase_key: index,
  });
  store.savePayments([{ txid: `tx-${index}`, diversifierIndex: index, zat, confirmations: 3 }], "cursor", 3);
  store.claimGeneration(`order-${index}`, 1, 1, 1);
  store.saveReport(`order-${index}`, "secret report", cents);
}

test("sums sales, ZEC and AI spending, and leaks nothing else", async () => {
  const { store, economics } = setup();
  sell(store, "1", 1_000_000, 6.1);
  sell(store, "2", 1_500_000, 6.2);
  store.insertOrder({ id: "unpaid", address: "u1x", diversifier_index: "3", price_zat: 9, findings: "[]", created_at: 0, purchase_key: "3" });
  store.savePayments([{ txid: "part", diversifierIndex: "3", zat: 5, confirmations: 3 }, { txid: "other", diversifierIndex: "9", zat: 7, confirmations: 3 }], "c", 3);
  store.beginTopUp({ id: "reference", zat: 1_000_000, created_at: 0 }, 0, 1_000_000);
  store.settleTopUp("reference", "sent", "tx-top-up");

  assert.deepEqual(await economics.get(), {
    demo: false,
    autoTopUp: true,
    reportsSold: 2,
    earnedZec: "0.025",
    aiSpentCents: 12.3,
    creditsCents: 250.5,
    topUps: [{ time: "1970-01-01T00:00:00.000Z", amountZec: "0.01", status: "sent", txid: "tx-top-up" }],
  });
});

test("no transaction id in demo", async () => {
  const { store, economics } = setup(true);
  store.beginTopUp({ id: "reference", zat: 1, created_at: 0 }, 0, 1);
  store.settleTopUp("reference", "sent", "demo-reference");
  const { demo, topUps } = await economics.get();
  assert.equal(demo, true);
  assert.ok(!("txid" in topUps[0]));
});

test("the outside services are asked once per cache period", async () => {
  const { clock, calls, economics } = setup();
  await Promise.all([economics.get(), economics.get()]);
  clock.now += 10_000;
  await economics.get();
  assert.deepEqual(calls, { account: 1, reconcile: 1 });
  clock.now += 10_000;
  await economics.get();
  assert.equal(calls.account, 2);
});

test("a silent wallet or Overpay leaves the rest readable", async () => {
  const down = () => Promise.reject(new Error("down"));
  const economics = createEconomics({
    store: openStore(":memory:"), demo: false, autoTopUp: false, now: () => 0, account: down, reconcile: down,
  });
  const { creditsCents, reportsSold } = await economics.get();
  assert.deepEqual([creditsCents, reportsSold], [null, 0]);
});
