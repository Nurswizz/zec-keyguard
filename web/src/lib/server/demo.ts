import { randomBytes } from "node:crypto";
import type { Store } from "#lib/server/store";
import type { Wallet } from "#lib/server/zecd";

const STEP_MS = 2_000;

/** Pretends every order is paid in full: seen after one step, then one confirmation per step. */
export function createDemoWallet(store: Store, now: () => number): Wallet {
  return {
    // Not a valid Zcash address on purpose: no wallet will send real money to it.
    newAddress: async () => {
      const id = randomBytes(8).toString("hex");
      return { address: `DEMO-NOT-A-REAL-ADDRESS-${id}`, diversifierIndex: id };
    },
    receivedSince: async () => ({
      cursor: "demo",
      payments: store.unpaidOrders().flatMap((order) => {
        const confirmations = Math.floor((now() - order.created_at) / STEP_MS) - 1;
        const { diversifier_index: diversifierIndex, price_zat: zat } = order;
        return confirmations < 0 ? [] : [{ txid: `demo-${diversifierIndex}`, diversifierIndex, zat, confirmations }];
      }),
    }),
  };
}
