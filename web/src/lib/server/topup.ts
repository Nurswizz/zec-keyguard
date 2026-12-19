import { randomUUID } from "node:crypto";
import { logError } from "#lib/server/http";
import type { AccountReader } from "#lib/server/overpay";
import type { Store } from "#lib/server/store";
import { NotSent, type Spender } from "#lib/server/zecd";

export interface TopUpRules {
  /** Top up when the credits are below this many US cents. */
  thresholdCents: number;
  amountZat: number;
  /** Per UTC day, without network fees. */
  dailyCapZat: number;
  /** Always stays in the wallet. */
  reserveZat: number;
}

interface Options {
  store: Store;
  spender: Spender;
  account: AccountReader;
  /** Null when automatic top-up is off. */
  rules: TopUpRules | null;
  now: () => number;
}

/** Overpay credits after 3 confirmations. The margin lets the credits arrive before the next check. */
export const SETTLED_CONFIRMATIONS = 10;
/** ZIP-317 fee of the largest send zecd builds by default: 50 actions, 5000 zatoshis each. */
const HIGHEST_FEE_ZAT = 250_000;
const DAY_MS = 86_400_000;

class TopUpBlocked extends Error {
  override name = "TopUpBlocked";
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

/** Turns earned ZEC into Overpay credits. Every path keeps one rule: no new send while an old one is open. */
export function createTopUp({ store, spender, account, rules, now }: Options) {
  /** Asks the wallet what became of the open top-up. */
  async function reconcile(): Promise<void> {
    const open = store.openTopUp();
    const sent = open && (await spender.findSend(open.id, open.txid));
    if (!sent) return;
    const isSettled = sent.confirmations >= SETTLED_CONFIRMATIONS;
    store.settleTopUp(open.id, sent.confirmations < 0 ? "failed" : isSettled ? "confirmed" : "sent", sent.txid);
  }

  async function send(address: string, amountZat: number, dailyCapZat: number) {
    const id = randomUUID();
    const dayStart = now() - (now() % DAY_MS);
    if (!store.beginTopUp({ id, zat: amountZat, created_at: now() }, dayStart, dailyCapZat)) return;
    try {
      store.settleTopUp(id, "sent", await spender.send(address, amountZat, id));
    } catch (error) {
      // Anything else leaves it "unknown": the money may have moved.
      if (error instanceof NotSent) store.settleTopUp(id, "failed", null);
      throw error;
    }
  }

  return {
    reconcile,

    /** Never throws: the caller has an order to serve. */
    async run(): Promise<void> {
      if (!rules) return;
      try {
        await reconcile();
        const open = store.openTopUp();
        if (open?.status === "unknown") throw new TopUpBlocked("last_outcome_unknown");
        if (open) return;

        const { address, balanceCents } = await account();
        if (!store.pinAllowance(address)) throw new TopUpBlocked("allowance_address_changed");
        if (balanceCents >= rules.thresholdCents) return;
        if ((await spender.balance()) < rules.reserveZat + rules.amountZat + HIGHEST_FEE_ZAT) return;
        await send(address, rules.amountZat, rules.dailyCapZat);
      } catch (error) {
        logError("credits were not topped up", error);
      }
    },
  };
}
