// Shared between GET /api/economics and the home page.

/**
 * "unknown" means the wallet has not said yet whether it sent, which stops new top-ups.
 * "confirmed" means mined deep enough for Overpay to have credited it.
 */
export type TopUpStatus = "unknown" | "sent" | "confirmed" | "failed";

/** Answer of GET /api/economics */
export interface Economics {
  /** True when payments, credits and top-ups are simulated; the UI must say so. */
  demo: boolean;
  /** Whether the site buys its own credits. */
  autoTopUp: boolean;
  reportsSold: number;
  earnedZec: string;
  aiSpentCents: number;
  /** Null when Overpay did not answer. */
  creditsCents: number | null;
  /** Newest first. */
  topUps: {
    /** ISO 8601 */
    time: string;
    amountZec: string;
    status: TopUpStatus;
    /** Only for real transactions. */
    txid?: string;
  }[];
}
