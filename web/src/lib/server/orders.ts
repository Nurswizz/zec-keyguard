import { randomUUID } from "node:crypto";
import type { Finding, Order, OrderStatus } from "#lib/contract";
import { HttpError, logError } from "#lib/server/http";
import { PurchaseFailed, type Reporter } from "#lib/server/report";
import type { OrderRow, Store } from "#lib/server/store";
import { formatZec } from "#lib/server/zec";
import type { Wallet } from "#lib/server/zecd";

// Also the depth of the wallet cursor: changing it in a live database would leave payments
// that are already behind the cursor with their old count.
const REQUIRED_CONFIRMATIONS = 3;
export const MAX_ATTEMPTS = 5;
/** Longer than one attempt can take, so a running generation is never mistaken for a dead one. */
export const LEASE_MS = 5 * 60_000;
const FIRST_PAUSE_MS = 30_000;

interface Options {
  store: Store;
  wallet: Wallet;
  report: Reporter;
  priceZat: number;
  demo: boolean;
  now: () => number;
  /** Runs a task after the response is sent. */
  defer: (task: () => Promise<void>) => void;
}

export function createOrders({ store, wallet, report, priceZat, demo, now, defer }: Options) {
  let syncing: Promise<void> | undefined;

  /** Simultaneous requests share one wallet call. */
  function syncPayments() {
    syncing ??= (async () => {
      const { payments, cursor } = await wallet.receivedSince(store.cursor(), REQUIRED_CONFIRMATIONS);
      store.savePayments(payments, cursor, REQUIRED_CONFIRMATIONS);
    })().finally(() => (syncing = undefined));
    return syncing;
  }

  /** Confirmations of the payment that completes the price, or null while the price is not covered. */
  function paidConfirmations(row: OrderRow): number | null {
    let total = 0;
    for (const { zat, confirmations } of store.payments(row.diversifier_index)) {
      total += zat;
      if (total >= row.price_zat) return confirmations;
    }
    return null;
  }

  async function generate(row: OrderRow) {
    try {
      store.saveReport(row.id, await report(JSON.parse(row.findings), row.purchase_key));
    } catch (error) {
      logError(`report attempt ${row.attempts} failed`, error);
      const pause = row.attempts < MAX_ATTEMPTS ? FIRST_PAUSE_MS * 2 ** (row.attempts - 1) : 0;
      // The same key makes Overpay replay the first purchase, so it changes only once that one is known to be lost.
      const key = error instanceof PurchaseFailed ? randomUUID() : row.purchase_key;
      store.releaseGeneration(row.id, row.attempts, now() + pause, key);
    }
  }

  function statusOf(row: OrderRow, paid: number | null): OrderStatus {
    if (row.status === "awaiting_payment") return paid === null ? "awaiting_payment" : "confirming";
    if (row.status === "generating" && row.attempts >= MAX_ATTEMPTS && row.retry_at <= now()) return "failed";
    return row.status;
  }

  function toOrder(row: OrderRow): Order {
    const amountZec = formatZec(row.price_zat);
    const paid = paidConfirmations(row);
    return {
      id: row.id,
      status: statusOf(row, paid),
      address: row.address,
      amountZec,
      paymentUri: `zcash:${row.address}?amount=${amountZec}`,
      confirmations: Math.min(paid ?? 0, REQUIRED_CONFIRMATIONS),
      requiredConfirmations: REQUIRED_CONFIRMATIONS,
      findings: JSON.parse(row.findings),
      report: row.report,
      demo,
    };
  }

  function find(id: string): OrderRow {
    const row = store.order(id);
    if (!row) throw new HttpError(404, "Order not found.");
    return row;
  }

  return {
    async create(findings: Finding[]): Promise<Order> {
      const { address, diversifierIndex } = await wallet.newAddress();
      const id = randomUUID();
      store.insertOrder({
        id,
        address,
        diversifier_index: diversifierIndex,
        price_zat: priceZat,
        findings: JSON.stringify(findings),
        created_at: now(),
        purchase_key: randomUUID(),
      });
      return toOrder(find(id));
    },

    async get(id: string): Promise<Order> {
      let row = find(id);
      if (row.status === "awaiting_payment") {
        await syncPayments();
        row = find(id);
      }
      const isPaid = row.status !== "awaiting_payment" || (paidConfirmations(row) ?? 0) >= REQUIRED_CONFIRMATIONS;
      const claimed = isPaid && store.claimGeneration(id, now(), LEASE_MS, MAX_ATTEMPTS);
      if (claimed) defer(() => generate(claimed));
      return toOrder(find(id));
    },
  };
}
