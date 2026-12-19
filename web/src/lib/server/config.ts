import { HttpError } from "#lib/server/http";
import { formatZec, parseZec } from "#lib/server/zec";

import type { TopUpRules } from "#lib/server/topup";

export type Language = "ru" | "en";

export interface LiveConfig {
  rpcUrl: string;
  rpcUser: string;
  rpcPassword: string;
  overpayToken: string;
  model: string;
  maxCents: number;
}

export interface Config {
  priceZat: number;
  language: Language;
  /** Null when automatic top-up is off. The demo always simulates it. */
  topUp: TopUpRules | null;
  /** The header in which a reverse proxy names the client, null without one. */
  trustedHeader: string | null;
  /** Null in demo mode, which then uses none of the live settings. */
  live: LiveConfig | null;
}

const REQUIRED = ["ZECD_RPC_URL", "ZECD_RPC_USER", "ZECD_RPC_PASSWORD", "OVERPAY_TOKEN"];

export function readConfig(env: Record<string, string | undefined>): Config {
  const priceZat = parseZec(env.REPORT_PRICE_ZEC || "0.001");
  if (!priceZat) throw new HttpError(503, "REPORT_PRICE_ZEC must be a positive amount with at most 8 decimals.");
  const language = env.REPORT_LANGUAGE || "en";
  if (language !== "ru" && language !== "en") throw new HttpError(503, 'REPORT_LANGUAGE must be "ru" or "en".');

  const maxCents = readCents(env, "OVERPAY_MAX_CENTS", 25, 1, 500);
  const rules = readTopUpRules(env, maxCents);
  const autoTopUp = readFlag(env, "AUTO_TOPUP");
  // Railway adds changing addresses of its own to X-Forwarded-For and names the client in X-Real-IP.
  const realIp = env.TRUST_PROXY === "x-real-ip";
  const trustedHeader = realIp ? "x-real-ip" : readFlag(env, "TRUST_PROXY") ? "x-forwarded-for" : null;

  if (env.DEMO_MODE === "true") {
    if (env.ZECD_RPC_URL && env.OVERPAY_TOKEN) {
      throw new HttpError(503, "DEMO_MODE=true conflicts with the live ZECD_RPC_URL and OVERPAY_TOKEN. Remove one of them.");
    }
    return { priceZat, language, topUp: rules, trustedHeader, live: null };
  }

  const missing = REQUIRED.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new HttpError(503, `Not configured: ${missing.join(", ")}. Set DEMO_MODE=true to simulate payments and reports.`);
  }

  const rpcUrl = env.ZECD_RPC_URL!;
  const url = URL.parse(rpcUrl);
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
    throw new HttpError(503, "ZECD_RPC_URL must be a plain http(s) URL. Put credentials in ZECD_RPC_USER and ZECD_RPC_PASSWORD.");
  }

  return {
    priceZat,
    language,
    topUp: autoTopUp ? rules : null,
    trustedHeader,
    live: {
      rpcUrl,
      rpcUser: env.ZECD_RPC_USER!,
      rpcPassword: env.ZECD_RPC_PASSWORD!,
      overpayToken: env.OVERPAY_TOKEN!,
      model: env.OVERPAY_MODEL || "~anthropic/claude-sonnet-latest",
      maxCents,
    },
  };
}

type Env = Record<string, string | undefined>;

// A typo must not empty the wallet, so the daily cap itself has a ceiling.
const HIGHEST_DAILY_CAP_ZAT = 100_000_000;

function readTopUpRules(env: Env, maxCents: number): TopUpRules {
  // Below the price ceiling of one report, reports could fail for lack of credits with no top-up due.
  const thresholdCents = readCents(env, "TOPUP_THRESHOLD_CENTS", Math.max(100, maxCents), maxCents, 10_000);
  const dailyCapZat = readAmount(env, "TOPUP_DAILY_CAP_ZEC", "0.003", HIGHEST_DAILY_CAP_ZAT);
  const amountZat = readAmount(env, "TOPUP_AMOUNT_ZEC", "0.001", HIGHEST_DAILY_CAP_ZAT);
  const reserveZat = readAmount(env, "TOPUP_RESERVE_ZEC", "0.002", Infinity);
  if (amountZat > dailyCapZat) throw new HttpError(503, "TOPUP_DAILY_CAP_ZEC must be at least TOPUP_AMOUNT_ZEC.");
  return { thresholdCents, amountZat, dailyCapZat, reserveZat };
}

function readAmount(env: Env, name: string, fallback: string, highest: number): number {
  const zat = parseZec(env[name] || fallback);
  if (!zat || zat > highest) {
    const limit = highest === Infinity ? "" : ` up to ${formatZec(highest)} ZEC`;
    throw new HttpError(503, `${name} must be a positive amount${limit} with at most 8 decimals.`);
  }
  return zat;
}

function readCents(env: Env, name: string, fallback: number, lowest: number, highest: number): number {
  const cents = Number(env[name] || fallback);
  if (!Number.isInteger(cents) || cents < lowest || cents > highest) {
    throw new HttpError(503, `${name} must be a whole number from ${lowest} to ${highest}.`);
  }
  return cents;
}

function readFlag(env: Env, name: string): boolean {
  const value = env[name] || "false";
  if (value !== "true" && value !== "false") throw new HttpError(503, `${name} must be "true" or "false".`);
  return value === "true";
}
