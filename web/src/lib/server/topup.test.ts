import assert from "node:assert/strict";
import { test } from "node:test";
import { createDemoAccount, createDemoSpender } from "#lib/server/demo";
import type { Account } from "#lib/server/overpay";
import { openStore } from "#lib/server/store";
import { createTopUp, SETTLED_CONFIRMATIONS, type TopUpRules } from "#lib/server/topup";
import { NotSent, type Sent, type Spender } from "#lib/server/zecd";

const DAY = 86_400_000;
const RULES: TopUpRules = { thresholdCents: 100, amountZat: 1_000_000, dailyCapZat: 2_500_000, reserveZat: 2_000_000 };

function setup(rules: TopUpRules | null = RULES) {
  const clock = { now: 100 * DAY };
  const account: Account = { address: "u1pinned", balanceCents: 99 };
  const chain = new Map<string, Sent>();
  const sends: [string, number, string][] = [];
  const wallet = {
    balance: 100_000_000,
    /** What happens to a send: the default answers with a txid. */
    onSend: async (reference: string) => (mine(reference, 0), `tx-${reference}`),
  };
  const mine = (reference: string, confirmations: number) =>
    chain.set(reference, { txid: `tx-${reference}`, confirmations });
  const spender: Spender = {
    balance: async () => wallet.balance,
    send: (address, zat, reference) => (sends.push([address, zat, reference]), wallet.onSend(reference)),
    findSend: async (reference) => chain.get(reference) ?? null,
  };
  const store = openStore(":memory:");
  const options = { store, spender, account: async () => ({ ...account }), rules, now: () => clock.now };
  const topUp = createTopUp(options);
  return {
    clock, account, sends, wallet, store, options, topUp, mine,
    confirmLast: () => mine(sends.at(-1)![2], SETTLED_CONFIRMATIONS),
    statuses: () => store.recentTopUps(10).map(({ status }) => status).reverse(),
  };
}

test("low credits send one top-up to the allowance address", async () => {
  const context = setup();
  await context.topUp.run();
  assert.deepEqual(context.sends.map(([address, zat]) => [address, zat]), [["u1pinned", 1_000_000]]);
  const [saved] = context.store.recentTopUps(10);
  assert.deepEqual([saved.status, saved.txid, saved.zat], ["sent", `tx-${saved.id}`, 1_000_000]);
});

test("disabled means no call to the wallet or to Overpay", async () => {
  const context = setup(null);
  const account = () => assert.fail("must not be called");
  await createTopUp({ ...context.options, account }).run();
  assert.equal(context.sends.length, 0);
});

test("enough credits send nothing", async () => {
  const context = setup();
  context.account.balanceCents = 100;
  await context.topUp.run();
  assert.equal(context.sends.length, 0);
});

test("the intent is on disk before the money moves", async () => {
  const context = setup();
  context.wallet.onSend = async (reference) => {
    assert.deepEqual([context.store.openTopUp()?.id, context.store.openTopUp()?.status], [reference, "unknown"]);
    return "tx";
  };
  await context.topUp.run();
  assert.deepEqual(context.statuses(), ["sent"]);
});

test("after a timeout nothing is sent again until the wallet shows the first send", async () => {
  const context = setup();
  context.wallet.onSend = () => Promise.reject(new Error("timeout"));
  await context.topUp.run();
  for (let i = 0; i < 3; i++) {
    context.clock.now += 10 * DAY;
    await context.topUp.run();
  }
  assert.deepEqual(context.statuses(), ["unknown"]);
  assert.equal(context.sends.length, 1);

  context.mine(context.sends[0][2], 0);
  await context.topUp.run();
  assert.deepEqual(context.statuses(), ["sent"]);
  assert.equal(context.store.recentTopUps(1)[0].txid, `tx-${context.sends[0][2]}`);
  assert.equal(context.sends.length, 1);
});

test("a sent top-up blocks the next one until it is settled", async () => {
  const context = setup();
  await context.topUp.run();
  context.mine(context.sends[0][2], SETTLED_CONFIRMATIONS - 1);
  await context.topUp.run();
  assert.equal(context.sends.length, 1);
  context.confirmLast();
  await context.topUp.run();
  assert.deepEqual(context.statuses(), ["confirmed", "sent"]);
});

test("an expired send and a definite refusal are failed, so a new one may go out", async () => {
  const context = setup();
  await context.topUp.run();
  context.mine(context.sends[0][2], -1);
  context.wallet.onSend = () => Promise.reject(new NotSent(-6));
  await context.topUp.run();
  assert.deepEqual(context.statuses(), ["failed", "failed"]);
});

test("concurrent triggers, even from two processes, send once", async () => {
  const context = setup();
  const secondProcess = createTopUp(context.options);
  await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? context.topUp : secondProcess).run()));
  assert.equal(context.sends.length, 1);
});

test("the daily cap holds until the next UTC day", async () => {
  const context = setup();
  context.clock.now = 101 * DAY - 1;
  for (let i = 0; i < 4; i++) {
    await context.topUp.run();
    context.confirmLast();
  }
  assert.equal(context.sends.length, 2);
  context.clock.now += 1;
  await context.topUp.run();
  assert.equal(context.sends.length, 3);
});

test("the reserve and the largest possible fee stay in the wallet", async () => {
  const context = setup();
  const needed = RULES.reserveZat + RULES.amountZat + 250_000;
  context.wallet.balance = needed - 1;
  await context.topUp.run();
  assert.equal(context.sends.length, 0);
  context.wallet.balance = needed;
  await context.topUp.run();
  assert.equal(context.sends.length, 1);
});

test("a changed allowance address stops top-ups until a human clears it", async () => {
  const context = setup();
  await context.topUp.run();
  context.confirmLast();
  context.account.address = "u1attacker";
  await context.topUp.run();
  context.account.address = "u1pinned";
  await context.topUp.run();
  assert.equal(context.sends.length, 1);
});

test("a failure anywhere never reaches the caller", async () => {
  const context = setup();
  await createTopUp({ ...context.options, account: () => Promise.reject(new Error("down")) }).run();
  context.options.spender.balance = () => Promise.reject(new Error("down"));
  await context.topUp.run();
  assert.equal(context.sends.length, 0);
});

test("the demo tops up by itself with a marked fake transaction", async () => {
  const { store, clock } = setup();
  const now = () => clock.now;
  const topUp = createTopUp({ store, spender: createDemoSpender(store, now), account: createDemoAccount(store), rules: RULES, now });
  const credits = async () => (await createDemoAccount(store)()).balanceCents;
  await topUp.run();
  assert.equal(store.recentTopUps(1).length, 0, "the demo starts with enough credits");

  store.insertOrder({ id: "o", address: "a", diversifier_index: "1", price_zat: 1, findings: "[]", created_at: 0, purchase_key: "k" });
  store.claimGeneration("o", now(), 1, 1);
  store.saveReport("o", "report", 10);
  assert.ok((await credits()) < RULES.thresholdCents);
  await topUp.run();
  assert.match(store.recentTopUps(1)[0].txid!, /^demo-/);
  clock.now += 60_000;
  await topUp.run();
  assert.equal(store.recentTopUps(1)[0].status, "confirmed");
  assert.ok((await credits()) > RULES.thresholdCents);
});
