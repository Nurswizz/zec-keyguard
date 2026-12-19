import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { createZecd, NotSent } from "#lib/server/zecd";
import { formatZec, parseZec } from "#lib/server/zec";

/** A fake zecd answering with raw JSON text, so number precision is tested for real. */
async function fakeZecd(t: TestContext, answer: (method: string, params: unknown[]) => [number, string]) {
  const calls: { method: string; params: unknown[]; auth?: string }[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { method, params } = JSON.parse(body);
    calls.push({ method, params, auth: request.headers.authorization });
    const [status, text] = answer(method, params);
    response.writeHead(status).end(text);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { calls, wallet: createZecd({ rpcUrl: url, rpcUser: "agent", rpcPassword: "pass" }) };
}

const BIG_INDEX = "309485009821345068724781055";

test("zec amounts convert exactly", () => {
  assert.equal(parseZec("0.00500000"), 500_000);
  assert.equal(parseZec("0.29"), 29_000_000);
  assert.equal(parseZec("20999999.99999999"), 2_099_999_999_999_999);
  for (const bad of ["-1", "1e-8", "0.000000001", "", "x"]) assert.equal(parseZec(bad), null);
  assert.equal(formatZec(500_000), "0.005");
  assert.equal(formatZec(100_000_000), "1");
  assert.equal(formatZec(1), "0.00000001");
});

test("asks for a fresh address and keeps an 88-bit diversifier index exact", async (t) => {
  const { calls, wallet } = await fakeZecd(t, () => [
    200,
    `{"result":{"address":"u1abc","diversifier_index":${BIG_INDEX}},"error":null,"id":1}`,
  ]);
  assert.deepEqual(await wallet.newAddress(), { address: "u1abc", diversifierIndex: BIG_INDEX });
  assert.deepEqual(calls[0].params, [0]);
  assert.equal(calls[0].auth, `Basic ${btoa("agent:pass")}`);
});

test("lists receipts only, summing the outputs one transaction sends to one address", async (t) => {
  const { calls, wallet } = await fakeZecd(t, () => [
    200,
    `{"result":{"transactions":[
      {"category":"receive","txid":"a","amount":0.00100000,"confirmations":1,"diversifier_index":${BIG_INDEX}},
      {"category":"receive","txid":"a","amount":0.00200000,"confirmations":1,"diversifier_index":${BIG_INDEX}},
      {"category":"receive","txid":"a","amount":0.29000000,"confirmations":1,"diversifier_index":7},
      {"category":"receive","txid":"old","amount":1.00000000,"confirmations":9},
      {"category":"send","txid":"b","amount":-1.00000000,"confirmations":0}
    ],"removed":[],"lastblock":"cafe"},"error":null,"id":1}`,
  ]);
  assert.deepEqual(await wallet.receivedSince("beef", 3), {
    cursor: "cafe",
    payments: [
      { txid: "a", diversifierIndex: BIG_INDEX, zat: 300_000, confirmations: 1 },
      { txid: "a", diversifierIndex: "7", zat: 29_000_000, confirmations: 1 },
    ],
  });
  assert.deepEqual(calls[0].params, ["beef", 3]);
});

test("an invalid cursor starts over from the beginning", async (t) => {
  const { calls, wallet } = await fakeZecd(t, (_, [cursor]) =>
    cursor
      ? [500, `{"result":null,"error":{"code":-5,"message":"Block not found"},"id":1}`]
      : [200, `{"result":{"transactions":[],"lastblock":"cafe"},"error":null,"id":1}`],
  );
  assert.equal((await wallet.receivedSince("gone", 3)).cursor, "cafe");
  assert.deepEqual(calls.map((call) => call.params[0]), ["gone", ""]);
});

test("wallet failures are a 503 that leaks no details", async (t) => {
  const { wallet } = await fakeZecd(t, () => [401, "agent:pass is wrong"]);
  await assert.rejects(wallet.newAddress(), (error: { status: number; message: string }) =>
    error.status === 503 && !error.message.includes("pass"));
});

const TXID = "e3".repeat(32);
const REFERENCE = "6c803a5c-915a-4f93-84b7-cf7bf39bacce";
const MEMO = Buffer.from(REFERENCE).toString("hex");

test("sends an exact decimal amount with the reference as memo", async (t) => {
  const { calls, wallet } = await fakeZecd(t, () => [200, `{"result":"${TXID}","error":null,"id":1}`]);
  assert.equal(await wallet.send("u1abc", 1_000_000, REFERENCE), TXID);
  const { method, params } = calls[0];
  assert.equal(method, "sendtoaddress");
  assert.deepEqual([params[0], params[1], params[11]], ["u1abc", "0.01", MEMO]);
  // Positions 5 and 10 (subtract fee, fee rate) are refused by zecd when set.
  assert.deepEqual([params[4], params[9], params.length], [false, null, 12]);
});

test("only a documented refusal or a closed port counts as not sent", async (t) => {
  const answers: [number, string, boolean][] = [
    [500, `{"result":null,"error":{"code":-6,"message":"Insufficient funds"}}`, true],
    [401, "", true],
    [500, `{"result":null,"error":{"code":-26,"message":"rejected"}}`, false],
    [500, `{"result":null,"error":{"code":-4,"message":"?"}}`, false],
    [502, "bad gateway", false],
    [200, `{"result":"not a txid","error":null}`, false],
  ];
  for (const [status, text, notSent] of answers) {
    const { wallet } = await fakeZecd(t, () => [status, text]);
    await assert.rejects(wallet.send("u1abc", 1, REFERENCE), (error) => error instanceof NotSent === notSent, text);
  }
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  const closed = createZecd({ rpcUrl: `http://127.0.0.1:${port}`, rpcUser: "a", rpcPassword: "b" });
  await assert.rejects(closed.send("u1abc", 1, REFERENCE), NotSent);
});

test("a send that outlives its timeout is not counted as not sent", async (t) => {
  const server = createServer(() => {});
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => (server.closeAllConnections(), server.close()));
  const rpcUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const wallet = createZecd({ rpcUrl, rpcUser: "a", rpcPassword: "b", sendTimeoutMs: 50 });
  await assert.rejects(wallet.send("u1abc", 1, REFERENCE), (error) => !(error instanceof NotSent));
});

test("finds a send by its memo, or by txid when memos are off", async (t) => {
  const { wallet } = await fakeZecd(t, () => [
    200,
    `{"result":[
      {"category":"receive","txid":"in","amount":0.01000000,"confirmations":1,"memo":"${MEMO}"},
      {"category":"send","txid":"other","amount":-0.01000000,"confirmations":1},
      {"category":"send","txid":"mine","amount":-0.01000000,"confirmations":-1,"memo":"${MEMO}","abandoned":true}
    ],"error":null,"id":1}`,
  ]);
  assert.deepEqual(await wallet.findSend(REFERENCE, null), { txid: "mine", confirmations: -1 });
  assert.deepEqual(await wallet.findSend("unknown", "other"), { txid: "other", confirmations: 1 });
  assert.equal(await wallet.findSend("unknown", null), null);
});

test("reads the spendable balance exactly", async (t) => {
  const { wallet } = await fakeZecd(t, () => [200, `{"result":0.29000000,"error":null,"id":1}`]);
  assert.equal(await wallet.balance(), 29_000_000);
});
