const ZAT_PER_ZEC = 100_000_000;

/** Exact decimal ZEC to integer zatoshis; null when the text is not a plain amount. */
export function parseZec(text: string): number | null {
  const match = /^(\d{1,8})(?:\.(\d{1,8}))?$/.exec(text);
  return match && Number(match[1]) * ZAT_PER_ZEC + Number((match[2] ?? "").padEnd(8, "0"));
}

export function formatZec(zat: number): string {
  const fraction = String(zat % ZAT_PER_ZEC).padStart(8, "0").replace(/0+$/, "");
  return `${Math.floor(zat / ZAT_PER_ZEC)}${fraction && `.${fraction}`}`;
}
