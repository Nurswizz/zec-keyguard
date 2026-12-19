import assert from "node:assert/strict";
import { test } from "node:test";
import type { Finding } from "#lib/contract";
import { createDemoWallet } from "#lib/server/demo";
import { createOrders, LEASE_MS, MAX_ATTEMPTS } from "#lib/server/orders";
import { PurchaseFailed } from "#lib/server/report";
import { openStore } from "#lib/server/store";
import type { Payment, Wallet } from "#lib/server/zecd";

const PRICE = 1_000_000;
const findings: Finding[] = [{ path: "a.env", line: 1, kind: "seed_phrase", severity: "critical" }];

/** A chain with listsinceblock's rules: a list of blocks, and a cursor that is a block height. */
function fakeChain() {
  const mined: { height: number; payment: Omit<Payment, "confirmations"> }[] = [];
  const mempool: Omit<Payment, "confirmations">[] = [];
  let tip = 100;
  let addresses = 0;
  const pay = (diversifierIndex: string, zat: number, txid: string) => ({ diversifierIndex, zat, txid });
  const wallet: Wallet = {
    newAddress: async () => ({ address: `u1test${++addresses}`, diversifierIndex: String(addresses) }),
    receivedSince: async (cursor, target) => ({
      payments: [
        ...mined
          .filter(({ height }) => height > Number(cursor || 0))
          .map(({ height, payment }) => ({ ...payment, confirmations: tip - height + 1 })),
        ...mempool.map((payment) => ({ ...payment, confirmations: 0 })),
      ],
      cursor: String(tip - target + 1),
    }),
  };
  return {
    wallet,
    mempool,
    mine(...payments: ReturnType<typeof pay>[]) {
      tip++;
      for (const payment of payments) mined.push({ height: tip, payment });
    },
    reorg() {
      for (const { payment } of mined.filter(({ height }) => height === tip)) mempool.push(payment);
      mined.splice(0, mined.length, ...mined.filter(({ height }) => height < tip));
    },
    pay,
  };
}

function setup(write: (findings: Finding[], key: string) => Promise<string> = async () => "report") {
  const chain = fakeChain();
  const clock = { now: 1_000_000 };
  const background: Promise<void>[] = [];
  const keys: string[] = [];
  const topUps: unknown[] = [];
  const options = {
    store: openStore(":memory:"),
    wallet: chain.wallet,
    report: async (list: Finding[], key: string) => (keys.push(key), { text: await write(list, key), cents: 6 }),
    topUp: async () => void topUps.push(null),
    priceZat: PRICE,
    demo: false,
    now: () => clock.now,
    defer: (task: () => Promise<void>) => void background.push(task()),
  };
  return { chain, clock, keys, topUps, options, orders: createOrders(options), settle: () => Promise.all(background) };
}

test("a new order waits for payment with a ZIP-321 request", async () => {
  const { orders } = setup();
  const order = await orders.create(findings);
  assert.match(order.id, /^[0-9a-f-]{36}$/);
  assert.equal(order.status, "awaiting_payment");
  assert.equal(order.amountZec, "0.01");
  assert.equal(order.paymentUri, "zcash:u1test1?amount=0.01");
  assert.deepEqual(order.findings, findings);
  assert.equal(order.demo, false);
  assert.deepEqual(await orders.get(order.id), order);
  await assert.rejects(orders.get("nope"), { status: 404 });
});

test("a payment goes mempool, confirming, generating, ready and the report is bought once", async () => {
  const { chain, orders, keys, settle } = setup();
  const { id } = await orders.create(findings);
  const payment = chain.pay("1", PRICE, "tx");
  chain.mempool.push(payment);
  assert.equal((await orders.get(id)).status, "confirming");
  chain.mempool.length = 0;
  chain.mine(payment);
  chain.mine();
  const confirming = await orders.get(id);
  assert.deepEqual([confirming.status, confirming.confirmations, confirming.requiredConfirmations], ["confirming", 2, 3]);
  chain.mine();
  assert.equal((await orders.get(id)).status, "generating");
  await settle();
  const ready = await orders.get(id);
  assert.deepEqual([ready.status, ready.report, ready.confirmations], ["ready", "report", 3]);
  assert.equal(keys.length, 1);
});

test("a payment is matched by diversifier index, never by amount", async () => {
  const { chain, orders } = setup();
  const first = await orders.create(findings);
  const second = await orders.create(findings);
  chain.mine(chain.pay("2", PRICE, "tx"), chain.pay("999", PRICE, "unrelated"));
  chain.mine();
  chain.mine();
  assert.equal((await orders.get(first.id)).status, "awaiting_payment");
  assert.equal((await orders.get(second.id)).status, "generating");
});

test("one transaction can pay two orders", async () => {
  const { chain, orders } = setup();
  const first = await orders.create(findings);
  const second = await orders.create(findings);
  chain.mine(chain.pay("1", PRICE, "tx"), chain.pay("2", PRICE, "tx"));
  chain.mine();
  chain.mine();
  assert.equal((await orders.get(first.id)).status, "generating");
  assert.equal((await orders.get(second.id)).status, "generating");
});

test("an underpayment does not unlock, re-listing its txid does not add up, a top-up does unlock", async () => {
  const { chain, orders } = setup();
  const { id } = await orders.create(findings);
  chain.mine(chain.pay("1", PRICE - 1, "tx"));
  for (let i = 0; i < 6; i++) {
    const order = await orders.get(id);
    assert.deepEqual([order.status, order.receivedZec], ["awaiting_payment", "0.00999999"]);
    assert.match(order.paymentUri, /\?amount=0\.00000001$/, "the request asks only for the rest");
    chain.mine();
  }
  chain.mine(chain.pay("1", 1, "tx2"));
  const complete = await orders.get(id);
  assert.deepEqual([complete.status, complete.receivedZec], ["confirming", undefined]);
  chain.mine();
  chain.mine();
  assert.equal((await orders.get(id)).status, "generating");
});

test("no payment is missed however the polls fall between blocks", async () => {
  for (let pollEvery = 1; pollEvery <= 7; pollEvery++) {
    const { chain, orders } = setup();
    const { id } = await orders.create(findings);
    const other = await orders.create(findings);
    for (let block = 1; block <= 21; block++) {
      if (block === 4) chain.mine(chain.pay("1", PRICE, "tx"));
      else chain.mine();
      // Polling another order moves the shared cursor too.
      if (block % pollEvery === 0) await orders.get(other.id);
    }
    assert.equal((await orders.get(id)).status, "generating", `polling every ${pollEvery} blocks`);
  }
});

test("a reorg takes confirmations back, and a vanished transaction stops counting", async () => {
  const { chain, orders } = setup();
  const { id } = await orders.create(findings);
  chain.mine(chain.pay("1", PRICE, "tx"));
  assert.equal((await orders.get(id)).confirmations, 1);
  chain.reorg();
  const back = await orders.get(id);
  assert.deepEqual([back.status, back.confirmations], ["confirming", 0]);
  chain.mempool.length = 0;
  assert.equal((await orders.get(id)).status, "awaiting_payment");
});

async function paid(context: ReturnType<typeof setup>) {
  const { id } = await context.orders.create(findings);
  context.chain.mine(context.chain.pay("1", PRICE, "tx"));
  context.chain.mine();
  context.chain.mine();
  return id;
}

test("concurrent requests, even from two processes, start one generation", async () => {
  const context = setup();
  const id = await paid(context);
  const secondProcess = createOrders(context.options);
  const answers = await Promise.all(
    Array.from({ length: 10 }, (_, i) => (i % 2 ? context.orders : secondProcess).get(id)),
  );
  assert.ok(answers.every((order) => order.status === "generating"));
  await context.settle();
  assert.equal(context.keys.length, 1);
});

test("a failure is retried after a pause with a new purchase, then reported as failed", async () => {
  const context = setup(async () => {
    throw new PurchaseFailed("refused");
  });
  const id = await paid(context);
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    assert.equal((await context.orders.get(id)).status, "generating");
    await context.settle();
    await context.orders.get(id);
    assert.equal(context.keys.length, attempt, "no retry before the pause is over");
    context.clock.now += LEASE_MS;
  }
  assert.equal((await context.orders.get(id)).status, "failed");
  assert.equal(context.keys.length, MAX_ATTEMPTS);
  assert.equal(new Set(context.keys).size, MAX_ATTEMPTS);
  assert.equal(context.topUps.length, MAX_ATTEMPTS, "missing credits are a reason to top up too");
});

test("the top-up starts after the report is saved, so it cannot delay the order", async () => {
  const context = setup();
  let finish = () => {};
  const orders = createOrders({ ...context.options, topUp: () => new Promise((done) => (finish = done)) });
  const id = await paid(context);
  await orders.get(id);
  await new Promise(setImmediate);
  assert.equal((await orders.get(id)).status, "ready");
  finish();
});

test("an unclear failure is retried with the same idempotency key", async () => {
  let calls = 0;
  const context = setup(async () => {
    if (++calls === 1) throw new Error("connection lost");
    return "report";
  });
  const id = await paid(context);
  await context.orders.get(id);
  await context.settle();
  context.clock.now += LEASE_MS;
  await context.orders.get(id);
  await context.settle();
  assert.equal((await context.orders.get(id)).status, "ready");
  assert.equal(context.keys[0], context.keys[1]);
});

test("an interrupted generation is picked up once its lease runs out", async () => {
  let calls = 0;
  const context = setup(() => (++calls === 1 ? new Promise(() => {}) : Promise.resolve("report")));
  const id = await paid(context);
  await context.orders.get(id);
  context.clock.now += LEASE_MS - 1;
  await context.orders.get(id);
  assert.equal(calls, 1);
  context.clock.now += 1;
  await context.orders.get(id);
  assert.equal(calls, 2);
});

test("the demo wallet confirms a payment by itself and the order says so", async () => {
  const context = setup();
  const now = () => context.clock.now;
  const orders = createOrders({ ...context.options, wallet: createDemoWallet(context.options.store, now), demo: true });
  const order = await orders.create(findings);
  assert.equal(order.demo, true);
  context.clock.now += 7_000;
  assert.equal((await orders.get(order.id)).status, "awaiting_payment");
  context.clock.now += 1_000;
  assert.equal((await orders.get(order.id)).status, "confirming");
  context.clock.now += 6_000;
  assert.equal((await orders.get(order.id)).status, "generating");
});
