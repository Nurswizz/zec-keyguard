import { randomBytes } from "node:crypto";
import type { AccountReader } from "#lib/server/overpay";
import type { Store } from "#lib/server/store";
import type { Spender, Wallet } from "#lib/server/zecd";

/** Long enough to look at the QR code. */
const PAID_AFTER_MS = 8_000;
const STEP_MS = 2_000;
/** Runs low after the first report, so the demo shows a top-up early. */
const START_CENTS = 104;
export const REPORT_CENTS = 6;
const CENTS_PER_ZEC = 10_000;
const ZAT_PER_ZEC = 100_000_000;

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

export function createDemoSpender(store: Store, now: () => number): Spender {
  return {
    balance: async () => ZAT_PER_ZEC,
    send: async (_address, _zat, reference) => `demo-${reference}`,
    findSend: async (reference) => {
      const sentAt = store.openTopUp()?.created_at ?? now();
      return { txid: `demo-${reference}`, confirmations: Math.floor((now() - sentAt) / STEP_MS) };
    },
  };
}

export function createDemoAccount(store: Store): AccountReader {
  return async () => ({
    address: "DEMO-NOT-A-REAL-ADDRESS",
    balanceCents: START_CENTS + (store.confirmedTopUpZat() / ZAT_PER_ZEC) * CENTS_PER_ZEC - store.sales().cents,
  });
}
