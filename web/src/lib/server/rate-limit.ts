import { HttpError } from "#lib/server/http";

const WINDOW_MS = 60_000;

// ponytail: counts live in one process and reset each minute, so a client can get twice the limit
// around the reset; move them to a shared store when the site runs on more than one server.
export function createRateLimit(limit: number, now: () => number) {
  const counts = new Map<string, number>();
  let resetAt = 0;

  return (key: string) => {
    if (now() >= resetAt) {
      counts.clear();
      resetAt = now() + WINDOW_MS;
    }
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    if (count > limit) throw new HttpError(429, "Too many requests at the moment. Please try again in a minute.");
  };
}

/** Anyone can send X-Forwarded-For, so without a trusted proxy all clients share one count. */
export function clientKey(headers: Headers, trustedHeader: string | null): string {
  const client = trustedHeader && headers.get(trustedHeader)?.split(",").at(-1)?.trim();
  return client || "everyone";
}
