import { HttpError } from "#lib/server/http";
import type { LiveConfig } from "#lib/server/config";
import { parseZec } from "#lib/server/zec";

/** Everything one transaction paid to one of our addresses. */
export interface Payment {
  txid: string;
  diversifierIndex: string;
  zat: number;
  /** Negative for an expired transaction. */
  confirmations: number;
}

export interface Wallet {
  newAddress(): Promise<{ address: string; diversifierIndex: string }>;
  /**
   * Payments in blocks after `cursor` plus the unmined ones. The returned cursor is the block that
   * has `confirmations` confirmations now, so anything shallower is listed again next time.
   */
  receivedSince(cursor: string | null, confirmations: number): Promise<{ payments: Payment[]; cursor: string }>;
}

class WalletError extends HttpError {
  readonly code?: number;

  constructor(code?: number, options?: ErrorOptions) {
    super(503, "The Zcash wallet is not available right now. Payments already sent are safe, please try again shortly.", options);
    this.code = code;
  }
}

const INVALID_CURSOR = -5;

export function createZecd({ rpcUrl, rpcUser, rpcPassword }: Pick<LiveConfig, "rpcUrl" | "rpcUser" | "rpcPassword">): Wallet {
  const authorization = `Basic ${Buffer.from(`${rpcUser}:${rpcPassword}`).toString("base64")}`;

  async function call(method: string, params: unknown[]): Promise<unknown> {
    let status: number | undefined;
    let answer: { result?: unknown; error?: { code: string } | null };
    try {
      const response = await fetch(rpcUrl, {
        method: "POST",
        headers: { Authorization: authorization, "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "1.0", id: 1, method, params }),
        signal: AbortSignal.timeout(10_000),
      });
      status = response.status;
      answer = JSON.parse(await response.text(), numbersAsText);
    } catch (cause) {
      throw new WalletError(status, { cause });
    }
    if (answer?.error || answer?.result == null) throw new WalletError(Number(answer?.error?.code ?? status));
    return answer.result;
  }

  return {
    async newAddress() {
      const { address, diversifier_index: diversifierIndex } = (await call("z_getaddressforaccount", [0])) as {
        address?: string;
        diversifier_index?: string;
      };
      if (!address || !diversifierIndex) throw new WalletError();
      return { address, diversifierIndex };
    },

    async receivedSince(cursor, confirmations) {
      const list = (since: string) => call("listsinceblock", [since, confirmations]);
      const answer = (await list(cursor ?? "").catch((error) => {
        if (cursor && error instanceof WalletError && error.code === INVALID_CURSOR) return list("");
        throw error;
      })) as { transactions: Record<string, string | undefined>[]; lastblock: string };

      const payments = new Map<string, Payment>();
      for (const entry of answer.transactions) {
        const { category, txid, amount, confirmations, diversifier_index: diversifierIndex } = entry;
        if (category !== "receive" || !diversifierIndex) continue;
        const zat = parseZec(amount ?? "");
        if (!txid || zat === null) throw new WalletError();
        const key = `${txid} ${diversifierIndex}`;
        const payment = payments.get(key) ?? { txid, diversifierIndex, zat: 0, confirmations: Number(confirmations) };
        payment.zat += zat;
        payments.set(key, payment);
      }
      return { payments: [...payments.values()], cursor: answer.lastblock };
    },
  };
}

// Amounts must not go through floats and a diversifier index can be 88 bits long.
function numbersAsText(_key: string, value: unknown, context?: { source: string }) {
  return typeof value === "number" && context ? context.source : value;
}
