import { join } from "node:path";
import { after } from "next/server";
import { readConfig } from "#lib/server/config";
import { createDemoWallet } from "#lib/server/demo";
import { createOrders } from "#lib/server/orders";
import { createOverpayReporter, demoReport } from "#lib/server/report";
import { openStore } from "#lib/server/store";
import { createZecd } from "#lib/server/zecd";

let orders: ReturnType<typeof createOrders> | undefined;

export function getOrders() {
  return (orders ??= build());
}

function build() {
  const { live, priceZat, language } = readConfig(process.env);
  // Separate files, so a demo order can never be opened as a real one or the other way round.
  const store = openStore(join(process.cwd(), "data", live ? "orders.db" : "demo.db"));
  return createOrders({
    store,
    wallet: live ? createZecd(live) : createDemoWallet(store, Date.now),
    report: live ? createOverpayReporter(live, language) : async (findings) => demoReport(findings, language),
    priceZat,
    demo: !live,
    now: Date.now,
    defer: after,
  });
}
