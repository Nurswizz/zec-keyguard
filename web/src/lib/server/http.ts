import type { ApiError } from "#lib/contract";

/** An error whose message is safe to show to the customer. */
export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string, options?: ErrorOptions) {
    super(message, options);
    this.status = status;
  }
}

/** Names and codes only: messages can carry URLs, credentials or findings. */
export function logError(context: string, error: unknown) {
  const codes: string[] = [];
  for (let e = error; e instanceof Error; e = e.cause) {
    const { code, status } = e as { code?: unknown; status?: unknown };
    codes.push([e.name, status, code].filter((part) => part !== undefined).join(" "));
  }
  console.error(`[api] ${context}: ${codes.join(" <- ") || "unknown error"}`);
}

export async function respond(status: number, handler: () => Promise<object>): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  try {
    return Response.json(await handler(), { status, headers });
  } catch (error) {
    const known = error instanceof HttpError ? error : new HttpError(500, "Something went wrong on our side.");
    if (known.status >= 500) logError("request failed", error);
    return Response.json({ error: known.message } satisfies ApiError, { status: known.status, headers });
  }
}
