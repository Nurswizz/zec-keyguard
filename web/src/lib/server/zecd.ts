import { HttpError } from "#lib/server/http";
import type { LiveConfig } from "#lib/server/config";
import { formatZec, parseZec } from "#lib/server/zec";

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

export interface Sent {
  txid: string;
  /** Negative for a transaction that expired and can never be mined. */
  confirmations: number;
}

/** Kept apart from `Wallet`, so the code that handles orders cannot spend. */
export interface Spender {
  /** Zatoshis that can be sent now. */
  balance(): Promise<number>;
  /** Answers the txid. Any error except `NotSent` means the money may have moved. */
  send(address: string, zat: number, reference: string): Promise<string>;
  /** Looks a send up by its reference or its txid. Null does not prove that nothing was sent. */
  findSend(reference: string, txid: string | null): Promise<Sent | null>;
}

class WalletError extends HttpError {
  readonly code?: number;

  constructor(code?: number, options?: ErrorOptions) {
    super(503, "The Zcash wallet is not available right now. Payments already sent are safe, please try again shortly.", options);
    this.code = code;
  }
}

/** The wallet certainly did not send. */
export class NotSent extends WalletError {
  override name = "NotSent";
}

const INVALID_CURSOR = -5;
// zecd documents these as checks made before a transaction is stored, 401 and 403 never reach the wallet.
// -4 and -26 are left out on purpose: they can come after the transaction was built.
const REFUSED_BEFORE_SENDING = [-3, -5, -6, -8, -10, -13, -18, 401, 403];
// ponytail: a send older than the last 1000 entries is not found and stays blocked, page through if sales get there.
const HISTORY_LENGTH = 1_000;

type ZecdOptions = Pick<LiveConfig, "rpcUrl" | "rpcUser" | "rpcPassword"> & { sendTimeoutMs?: number };

/** zecd proves a transaction inside the request, so a send takes seconds and may queue. */
export function createZecd({ rpcUrl, rpcUser, rpcPassword, sendTimeoutMs = 120_000 }: ZecdOptions): Wallet & Spender {
  const authorization = `Basic ${Buffer.from(`${rpcUser}:${rpcPassword}`).toString("base64")}`;

  async function call(method: string, params: unknown[], timeoutMs = 10_000): Promise<unknown> {
    let status: number | undefined;
    let answer: { result?: unknown; error?: { code: string } | null };
    try {
      const response = await fetch(rpcUrl, {
        method: "POST",
        headers: { Authorization: authorization, "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "1.0", id: 1, method, params }),
        signal: AbortSignal.timeout(timeoutMs),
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

    async balance() {
      const zat = parseZec(String(await call("getbalance", [])));
      if (zat === null) throw new WalletError();
      return zat;
    },

    async send(address, zat, reference) {
      const params = [address, formatZec(zat), "", "", false, false, null, "", false, null, false, toMemo(reference)];
      const txid = await call("sendtoaddress", params, sendTimeoutMs).catch((error) => {
        const neverConnected = error.cause?.cause?.code === "ECONNREFUSED";
        if (neverConnected || REFUSED_BEFORE_SENDING.includes(error.code)) throw new NotSent(error.code, { cause: error });
        throw error;
      });
      if (typeof txid !== "string" || !/^[0-9a-f]{64}$/.test(txid)) throw new WalletError();
      return txid;
    },

    async findSend(reference, txid) {
      const entries = (await call("listtransactions", ["*", HISTORY_LENGTH])) as Record<string, string | undefined>[];
      const entry = entries.find(
        ({ category, ...sent }) => category === "send" && (sent.txid === txid || sent.memo?.startsWith(toMemo(reference))),
      );
      return entry?.txid ? { txid: entry.txid, confirmations: Number(entry.confirmations) } : null;
    },
  };
}

/** The wallet keeps memos, which makes the memo the proof of which send is ours after a lost answer. */
const toMemo = (reference: string) => Buffer.from(reference).toString("hex");

// Amounts must not go through floats and a diversifier index can be 88 bits long.
function numbersAsText(_key: string, value: unknown, context?: { source: string }) {
  return typeof value === "number" && context ? context.source : value;
}
