import { join } from "node:path";
import { after } from "next/server";
import { readConfig } from "#lib/server/config";
import { createDemoAccount, createDemoSpender, createDemoWallet, REPORT_CENTS } from "#lib/server/demo";
import { createEconomics } from "#lib/server/economics";
import { createOrders } from "#lib/server/orders";
import { createOverpayAccount } from "#lib/server/overpay";
import { clientKey, createRateLimit } from "#lib/server/rate-limit";
import { createOverpayReporter, demoReport } from "#lib/server/report";
import { openStore } from "#lib/server/store";
import { createTopUp } from "#lib/server/topup";
import { createZecd } from "#lib/server/zecd";

const ORDERS_PER_MINUTE = 30;
/** An open order page asks every few seconds, and each answer can cost a call to the wallet. */
const READS_PER_MINUTE = 300;

let services: ReturnType<typeof build> | undefined;

export function getServices() {
  return (services ??= build());
}

function build() {
  const { live, priceZat, language, topUp: rules, trustedHeader } = readConfig(process.env);
  const now = Date.now;
  const demo = !live;
  // Separate files, so a demo order can never be opened as a real one or the other way round.
  const store = openStore(join(process.cwd(), "data", live ? "orders.db" : "demo.db"));
  const zecd = live && createZecd(live);
  const account = live ? createOverpayAccount(live.overpayToken) : createDemoAccount(store);
  const topUp = createTopUp({ store, spender: zecd ?? createDemoSpender(store, now), account, rules, now });
  const checkOrders = createRateLimit(ORDERS_PER_MINUTE, now);
  const checkReads = createRateLimit(READS_PER_MINUTE, now);

  return {
    orders: createOrders({
      store,
      wallet: zecd ?? createDemoWallet(store, now),
      report: live
        ? createOverpayReporter(live, language)
        : async (findings) => ({ text: demoReport(findings, language), cents: REPORT_CENTS }),
      topUp: topUp.run,
      priceZat,
      demo,
      now,
      defer: after,
    }),
    economics: createEconomics({ store, account, reconcile: topUp.reconcile, autoTopUp: rules !== null, demo, now }),
    limitOrders: (request: Request) => checkOrders(clientKey(request.headers, trustedHeader)),
    limitReads: (request: Request) => checkReads(clientKey(request.headers, trustedHeader)),
  };
}
