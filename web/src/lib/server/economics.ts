import type { Economics } from "#lib/economics";
import { logError } from "#lib/server/http";
import type { AccountReader } from "#lib/server/overpay";
import type { Store } from "#lib/server/store";
import { formatZec } from "#lib/server/zec";

const CACHE_MS = 15_000;
const SHOWN_TOP_UPS = 3;

interface Options {
  store: Store;
  account: AccountReader;
  /** Updates the status of the open top-up. Reads the wallet, never sends. */
  reconcile: () => Promise<void>;
  autoTopUp: boolean;
  demo: boolean;
  now: () => number;
}

export function createEconomics({ store, account, reconcile, autoTopUp, demo, now }: Options) {
  let cached: { at: number; value: Promise<Economics> } | undefined;

  async function read(): Promise<Economics> {
    await reconcile().catch((error) => logError("top-up status is not known", error));
    const credits = await account().catch((error) => logError("credits are not known", error));
    const { sold, cents, zat } = store.sales();
    return {
      demo,
      autoTopUp,
      reportsSold: sold,
      earnedZec: formatZec(zat),
      aiSpentCents: roundCents(cents),
      creditsCents: credits ? roundCents(credits.balanceCents) : null,
      topUps: store.recentTopUps(SHOWN_TOP_UPS).map(({ created_at, zat, status, txid }) => ({
        time: new Date(created_at).toISOString(),
        amountZec: formatZec(zat),
        status,
        ...(txid && !demo && { txid }),
      })),
    };
  }

  return {
    /** Simultaneous requests and those within the cache period share one read. */
    get(): Promise<Economics> {
      if (!cached || now() - cached.at >= CACHE_MS) cached = { at: now(), value: read() };
      return cached.value;
    },
  };
}

/** Overpay counts to a ten-thousandth of a cent; sums of floats drift below that. */
const roundCents = (cents: number) => Math.round(cents * 10_000) / 10_000;
