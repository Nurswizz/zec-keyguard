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
  /** Reloads the credits when they run low. Must not throw. */
  topUp: () => Promise<void>;
  priceZat: number;
  demo: boolean;
  now: () => number;
  /** Runs a task after the response is sent. */
  defer: (task: () => Promise<void>) => void;
}

export function createOrders({ store, wallet, report, topUp, priceZat, demo, now, defer }: Options) {
  let syncing: Promise<void> | undefined;

  /** Simultaneous requests share one wallet call. */
  function syncPayments() {
    syncing ??= (async () => {
      const { payments, cursor } = await wallet.receivedSince(store.cursor(), REQUIRED_CONFIRMATIONS);
      store.savePayments(payments, cursor, REQUIRED_CONFIRMATIONS);
    })().finally(() => (syncing = undefined));
    return syncing;
  }

  /** `confirmations` are those of the payment that completes the price, null while it is not covered. */
  function paid(row: OrderRow): { receivedZat: number; confirmations: number | null } {
    let receivedZat = 0;
    for (const { zat, confirmations } of store.payments(row.diversifier_index)) {
      receivedZat += zat;
      if (receivedZat >= row.price_zat) return { receivedZat, confirmations };
    }
    return { receivedZat, confirmations: null };
  }

  async function generate(row: OrderRow) {
    try {
      const { text, cents } = await report(JSON.parse(row.findings), row.purchase_key);
      store.saveReport(row.id, text, cents);
    } catch (error) {
      logError(`report attempt ${row.attempts} failed`, error);
      const pause = row.attempts < MAX_ATTEMPTS ? FIRST_PAUSE_MS * 2 ** (row.attempts - 1) : 0;
      // The same key makes Overpay replay the first purchase, so it changes only once that one is known to be lost.
      const key = error instanceof PurchaseFailed ? randomUUID() : row.purchase_key;
      store.releaseGeneration(row.id, row.attempts, now() + pause, key);
    }
  }

  function statusOf(row: OrderRow, confirmations: number | null): OrderStatus {
    if (row.status === "awaiting_payment") return confirmations === null ? "awaiting_payment" : "confirming";
    if (row.status === "generating" && row.attempts >= MAX_ATTEMPTS && row.retry_at <= now()) return "failed";
    return row.status;
  }

  function toOrder(row: OrderRow): Order {
    const { receivedZat, confirmations } = paid(row);
    const isPartial = confirmations === null && receivedZat > 0;
    const dueZat = isPartial ? row.price_zat - receivedZat : row.price_zat;
    return {
      id: row.id,
      status: statusOf(row, confirmations),
      address: row.address,
      amountZec: formatZec(row.price_zat),
      receivedZec: isPartial ? formatZec(receivedZat) : undefined,
      paymentUri: `zcash:${row.address}?amount=${formatZec(dueZat)}`,
      confirmations: Math.min(confirmations ?? 0, REQUIRED_CONFIRMATIONS),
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
      const isPaid = row.status !== "awaiting_payment" || (paid(row).confirmations ?? 0) >= REQUIRED_CONFIRMATIONS;
      const claimed = isPaid && store.claimGeneration(id, now(), LEASE_MS, MAX_ATTEMPTS);
      if (claimed) {
        defer(async () => {
          await generate(claimed);
          await topUp();
        });
      }
      return toOrder(find(id));
    },
  };
}
