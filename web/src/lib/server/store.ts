import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TopUpStatus } from "#lib/economics";
import type { Payment } from "#lib/server/zecd";

export interface OrderRow {
  id: string;
  address: string;
  diversifier_index: string;
  price_zat: number;
  findings: string;
  created_at: number;
  status: "awaiting_payment" | "generating" | "ready";
  attempts: number;
  /** While generating: when the next attempt may start. Covers both a crash and a pause after a failure. */
  retry_at: number;
  purchase_key: string;
  report: string | null;
}

export interface TopUpRow {
  id: string;
  zat: number;
  created_at: number;
  /** "unknown" from before the send until the wallet shows what became of it. */
  status: TopUpStatus;
  txid: string | null;
}

const SCHEMA = `
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    address TEXT NOT NULL,
    diversifier_index TEXT NOT NULL UNIQUE,
    price_zat INTEGER NOT NULL,
    findings TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'awaiting_payment',
    attempts INTEGER NOT NULL DEFAULT 0,
    retry_at INTEGER NOT NULL DEFAULT 0,
    purchase_key TEXT NOT NULL,
    report TEXT
  ) STRICT;
  CREATE TABLE IF NOT EXISTS payments (
    txid TEXT NOT NULL,
    diversifier_index TEXT NOT NULL,
    zat INTEGER NOT NULL,
    confirmations INTEGER NOT NULL,
    PRIMARY KEY (txid, diversifier_index)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS payments_by_index ON payments (diversifier_index);
  CREATE TABLE IF NOT EXISTS cursor (id INTEGER PRIMARY KEY CHECK (id = 1), block TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS topups (
    id TEXT PRIMARY KEY,
    zat INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'unknown',
    txid TEXT
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS one_open_topup ON topups ((1)) WHERE status IN ('unknown', 'sent');
  CREATE TABLE IF NOT EXISTS allowance (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    address TEXT NOT NULL,
    changed INTEGER NOT NULL DEFAULT 0
  ) STRICT;
`;

export type Store = ReturnType<typeof openStore>;

export function openStore(file: string) {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  // Databases made before costs were recorded.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('orders') WHERE name = 'cost_cents'").get()) {
    db.exec("ALTER TABLE orders ADD COLUMN cost_cents REAL");
  }

  return {
    insertOrder(order: Pick<OrderRow, "id" | "address" | "diversifier_index" | "price_zat" | "findings" | "created_at" | "purchase_key">) {
      db.prepare(
        `INSERT INTO orders (id, address, diversifier_index, price_zat, findings, created_at, purchase_key)
         VALUES (:id, :address, :diversifier_index, :price_zat, :findings, :created_at, :purchase_key)`,
      ).run(order);
    },

    order(id: string) {
      return db.prepare("SELECT * FROM orders WHERE id = ?").get(id) as OrderRow | undefined;
    },

    unpaidOrders() {
      return db.prepare("SELECT * FROM orders WHERE status = 'awaiting_payment'").all() as unknown as OrderRow[];
    },

    cursor() {
      return (db.prepare("SELECT block FROM cursor").get()?.block as string | undefined) ?? null;
    },

    payments(diversifierIndex: string) {
      return db
        .prepare("SELECT zat, confirmations FROM payments WHERE diversifier_index = ? AND confirmations >= 0 ORDER BY confirmations DESC")
        .all(diversifierIndex) as unknown as Pick<Payment, "zat" | "confirmations">[];
    },

    /**
     * Saves a wallet answer together with its cursor, in one transaction. The wallet lists every
     * payment below `settledAt` confirmations each time, so the ones it stopped listing are gone.
     */
    savePayments(payments: Payment[], cursor: string, settledAt: number) {
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare("DELETE FROM payments WHERE confirmations < ?").run(settledAt);
        const save = db.prepare("INSERT OR REPLACE INTO payments (txid, diversifier_index, zat, confirmations) VALUES (?, ?, ?, ?)");
        for (const p of payments) save.run(p.txid, p.diversifierIndex, p.zat, p.confirmations);
        db.prepare("INSERT OR REPLACE INTO cursor (id, block) VALUES (1, ?)").run(cursor);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },

    /** Moves a paid order into generation. Only one caller gets the row back, the others get undefined. */
    claimGeneration(id: string, now: number, leaseMs: number, maxAttempts: number) {
      return db
        .prepare(
          `UPDATE orders SET status = 'generating', attempts = attempts + 1, retry_at = :now + :leaseMs
           WHERE id = :id AND status != 'ready' AND attempts < :maxAttempts AND retry_at <= :now
           RETURNING *`,
        )
        .get({ id, now, leaseMs, maxAttempts }) as OrderRow | undefined;
    },

    saveReport(id: string, report: string, costCents: number) {
      db.prepare("UPDATE orders SET status = 'ready', report = ?, cost_cents = ? WHERE id = ? AND status = 'generating'").run(
        report,
        costCents,
        id,
      );
    },

    /** Ignored when a later attempt has taken over. */
    releaseGeneration(id: string, attempt: number, retryAt: number, purchaseKey: string) {
      db.prepare(
        "UPDATE orders SET retry_at = ?, purchase_key = ? WHERE id = ? AND status = 'generating' AND attempts = ?",
      ).run(retryAt, purchaseKey, id, attempt);
    },

    sales() {
      return db
        .prepare(
          `SELECT COUNT(*) FILTER (WHERE status = 'ready') AS sold, COALESCE(SUM(cost_cents), 0) AS cents,
             (SELECT COALESCE(SUM(zat), 0) FROM payments JOIN orders USING (diversifier_index)
              WHERE status != 'awaiting_payment') AS zat
           FROM orders`,
        )
        .get() as { sold: number; cents: number; zat: number };
    },

    openTopUp() {
      return db.prepare("SELECT * FROM topups WHERE status IN ('unknown', 'sent')").get() as TopUpRow | undefined;
    },

    recentTopUps(limit: number) {
      return db.prepare("SELECT * FROM topups ORDER BY created_at DESC, rowid DESC LIMIT ?").all(limit) as unknown as TopUpRow[];
    },

    confirmedTopUpZat() {
      return db.prepare("SELECT COALESCE(SUM(zat), 0) AS zat FROM topups WHERE status = 'confirmed'").get()?.zat as number;
    },

    /** Records the intent to send. False when another top-up is open or the day's cap would be exceeded. */
    beginTopUp({ id, zat, created_at }: Pick<TopUpRow, "id" | "zat" | "created_at">, dayStart: number, dailyCapZat: number) {
      const { changes } = db
        .prepare(
          `INSERT INTO topups (id, zat, created_at) SELECT :id, :zat, :created_at
           WHERE :zat + (SELECT COALESCE(SUM(zat), 0) FROM topups WHERE created_at >= :dayStart AND status != 'failed') <= :dailyCapZat
           ON CONFLICT DO NOTHING`,
        )
        .run({ id, zat, created_at, dayStart, dailyCapZat });
      return changes === 1;
    },

    settleTopUp(id: string, status: TopUpStatus, txid: string | null) {
      db.prepare("UPDATE topups SET status = ?, txid = ? WHERE id = ? AND status IN ('unknown', 'sent')").run(status, txid, id);
    },

    /** Remembers the first address. False once a different one was seen, until a human deletes the row. */
    pinAllowance(address: string) {
      db.prepare("INSERT INTO allowance (id, address) VALUES (1, ?) ON CONFLICT DO UPDATE SET changed = changed OR address != excluded.address").run(address);
      return db.prepare("SELECT changed FROM allowance").get()?.changed === 0;
    },
  };
}
