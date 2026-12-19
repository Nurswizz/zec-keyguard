import { HttpError } from "#lib/server/http";
import { parseZec } from "#lib/server/zec";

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
  /** Null in demo mode, which then uses none of the live settings. */
  live: LiveConfig | null;
}

const REQUIRED = ["ZECD_RPC_URL", "ZECD_RPC_USER", "ZECD_RPC_PASSWORD", "OVERPAY_TOKEN"];

export function readConfig(env: Record<string, string | undefined>): Config {
  const priceZat = parseZec(env.REPORT_PRICE_ZEC || "0.01");
  if (!priceZat) throw new HttpError(503, "REPORT_PRICE_ZEC must be a positive amount with at most 8 decimals.");
  const language = env.REPORT_LANGUAGE || "en";
  if (language !== "ru" && language !== "en") throw new HttpError(503, 'REPORT_LANGUAGE must be "ru" or "en".');

  if (env.DEMO_MODE === "true") {
    if (env.ZECD_RPC_URL && env.OVERPAY_TOKEN) {
      throw new HttpError(503, "DEMO_MODE=true conflicts with the live ZECD_RPC_URL and OVERPAY_TOKEN. Remove one of them.");
    }
    return { priceZat, language, live: null };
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
  const maxCents = Number(env.OVERPAY_MAX_CENTS || "25");
  if (!Number.isInteger(maxCents) || maxCents < 1 || maxCents > 500) {
    throw new HttpError(503, "OVERPAY_MAX_CENTS must be a whole number from 1 to 500.");
  }

  return {
    priceZat,
    language,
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
