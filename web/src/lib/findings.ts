import { FINDING_KINDS, type Finding, type FindingKind } from "#lib/contract";

export const MAX_FINDINGS = 200;

interface KindInfo {
  label: string;
  /** "spend" keys can move funds, "view" keys only reveal payments. */
  power: "spend" | "view";
  risk: string;
}

export const KIND_INFO: Record<FindingKind, KindInfo> = {
  wallet_file: {
    label: "Wallet file",
    power: "spend",
    risk: "Usually holds the keys of the whole wallet. Without a strong password, anyone who has the file can take everything.",
  },
  seed_phrase: {
    label: "Seed phrase",
    power: "spend",
    risk: "Restores the whole wallet. Anyone who reads it can take everything in it.",
  },
  sapling_spending_key: {
    label: "Sapling spending key",
    power: "spend",
    risk: "Can spend the shielded Sapling funds this key controls.",
  },
  transparent_private_key: {
    label: "Transparent private key",
    power: "spend",
    risk: "Can spend everything at the matching transparent address.",
  },
  unified_full_viewing_key: {
    label: "Unified full viewing key",
    power: "view",
    risk: "Reveals incoming and outgoing payments, with amounts and memos. It cannot spend.",
  },
  unified_incoming_viewing_key: {
    label: "Unified incoming viewing key",
    power: "view",
    risk: "Reveals every incoming payment, with amounts and memos. It cannot spend.",
  },
  sapling_viewing_key: {
    label: "Sapling viewing key",
    power: "view",
    risk: "Reveals shielded Sapling payments, with amounts and memos. It cannot spend.",
  },
};

export type ParseResult = { ok: true; findings: Finding[] } | { ok: false; error: string };

/** Builds each finding from the four contract fields, so nothing else pasted can reach the server. */
function toFinding(value: unknown): Finding | null {
  if (typeof value !== "object" || value === null) return null;
  const { path, line, kind, severity } = value as Record<string, unknown>;
  const knownKind = FINDING_KINDS.find((known) => known === kind);
  if (typeof path !== "string" || path === "") return null;
  if (typeof line !== "number" || !Number.isInteger(line) || line < 1) return null;
  if (!knownKind || (severity !== "critical" && severity !== "high")) return null;
  return { path, line, kind: knownKind, severity };
}

/** Error messages never quote the input: it may be a real key pasted by mistake. */
export function parseFindings(text: string): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return {
      ok: false,
      error:
        "This is not valid JSON. If you copied the terminal, keep only the part from the first [ to the last ].",
    };
  }
  if (!Array.isArray(data)) {
    return { ok: false, error: "This JSON is not keyguard output. Expected a list that starts with [." };
  }
  if (data.length > MAX_FINDINGS) {
    return {
      ok: false,
      error: `That is ${data.length} findings, and one report covers up to ${MAX_FINDINGS}. Scan one folder at a time.`,
    };
  }
  const findings = data.map(toFinding);
  const invalid = findings.indexOf(null);
  if (invalid !== -1) {
    return {
      ok: false,
      error: `Item ${invalid + 1} is not a keyguard finding. Each one needs a path, line, kind and severity.`,
    };
  }
  return { ok: true, findings: findings as Finding[] };
}

export function groupByKind(findings: Finding[]) {
  return FINDING_KINDS.map((kind) => ({
    kind,
    findings: findings.filter((finding) => finding.kind === kind),
  })).filter((group) => group.findings.length > 0);
}

export const SAMPLE_JSON = JSON.stringify(
  [
    { path: "examples/restore-wallet.ts", line: 12, kind: "seed_phrase", severity: "critical" },
    { path: "tests/fixtures/wallet.json", line: 4, kind: "seed_phrase", severity: "critical" },
    { path: "scripts/payout.py", line: 31, kind: "transparent_private_key", severity: "critical" },
    { path: "deploy/.env.staging", line: 8, kind: "unified_full_viewing_key", severity: "high" },
  ] satisfies Finding[],
  null,
  2,
);
