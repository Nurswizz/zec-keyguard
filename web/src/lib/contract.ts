// Shared between the API routes and the UI. The finding shape is what
// `keyguard --json` prints.

export const FINDING_KINDS = [
  "wallet_file",
  "seed_phrase",
  "sapling_spending_key",
  "transparent_private_key",
  "unified_full_viewing_key",
  "unified_incoming_viewing_key",
  "sapling_viewing_key",
] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

export type Severity = "critical" | "high";

export interface Finding {
  path: string;
  line: number;
  kind: FindingKind;
  severity: Severity;
}

/** POST /api/orders */
export interface CreateOrderRequest {
  findings: Finding[];
}

export type OrderStatus = "awaiting_payment" | "confirming" | "generating" | "ready" | "failed";

/** Answer of POST /api/orders and GET /api/orders/:id */
export interface Order {
  id: string;
  status: OrderStatus;
  address: string;
  amountZec: string;
  /** Set while the payments cover only a part of `amountZec`. `paymentUri` then asks for the rest. */
  receivedZec?: string;
  /** ZIP-321 payment request, for the link and the QR code. */
  paymentUri: string;
  confirmations: number;
  requiredConfirmations: number;
  findings: Finding[];
  /** Markdown, set once status is "ready". Render as text, never as raw HTML. */
  report: string | null;
  /** True when payments and AI are simulated; the UI must say so. */
  demo: boolean;
}

export interface ApiError {
  error: string;
}
