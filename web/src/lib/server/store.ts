import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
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
`;

export type Store = ReturnType<typeof openStore>;

export function openStore(file: string) {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);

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

    saveReport(id: string, report: string) {
      db.prepare("UPDATE orders SET status = 'ready', report = ? WHERE id = ? AND status = 'generating'").run(report, id);
    },

    /** Ignored when a later attempt has taken over. */
    releaseGeneration(id: string, attempt: number, retryAt: number, purchaseKey: string) {
      db.prepare(
        "UPDATE orders SET retry_at = ?, purchase_key = ? WHERE id = ? AND status = 'generating' AND attempts = ?",
      ).run(retryAt, purchaseKey, id, attempt);
    },
  };
}
