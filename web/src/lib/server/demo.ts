import { randomBytes } from "node:crypto";
import type { Store } from "#lib/server/store";
import type { Wallet } from "#lib/server/zecd";

/** Long enough to look at the QR code. */
const PAID_AFTER_MS = 8_000;
const STEP_MS = 2_000;

/** Pretends every order is paid in full, then adds one confirmation per step. */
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
        const confirmations = Math.floor((now() - order.created_at - PAID_AFTER_MS) / STEP_MS);
        const { diversifier_index: diversifierIndex, price_zat: zat } = order;
        return confirmations < 0 ? [] : [{ txid: `demo-${diversifierIndex}`, diversifierIndex, zat, confirmations }];
      }),
    }),
  };
}
