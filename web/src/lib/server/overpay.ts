import { HttpError } from "#lib/server/http";

export const OVERPAY_URL = "https://overpay.com";

export interface Account {
  /** The account's standing address: ZEC sent there becomes credits. */
  address: string;
  balanceCents: number;
}

export type AccountReader = () => Promise<Account>;

// Mainnet prefix, bech32 alphabet, and the length of at least one shielded receiver. zecd checks the checksum.
const UNIFIED_ADDRESS = /^u1[02-9ac-hj-np-z]{100,500}$/;

/** The SDK has no call for this address yet. */
export function createOverpayAccount(token: string, baseUrl = OVERPAY_URL): AccountReader {
  return async () => {
    const response = await fetch(`${baseUrl}/api/v1/merchant_credits/allowance_address`, {
      headers: { Authorization: `Bearer ${token}` },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new HttpError(response.status, "Overpay refused to name the allowance address.");
    const { coin, address, balance_cents: balanceCents } = (await response.json()).data ?? {};
    if (coin !== "zcash" || !UNIFIED_ADDRESS.test(address) || !Number.isFinite(balanceCents)) {
      throw new Error("Overpay answered no usable allowance address");
    }
    return { address, balanceCents };
  };
}
