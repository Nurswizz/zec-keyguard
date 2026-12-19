import { getServices } from "#lib/server/index";
import { respond } from "#lib/server/http";

/** A report takes up to a few minutes and is written after the response. */
export const maxDuration = 300;

export async function GET(request: Request, { params }: RouteContext<"/api/orders/[id]">) {
  const { id } = await params;
  return respond(200, async () => {
    const { orders, limitReads } = getServices();
    limitReads(request);
    return orders.get(id);
  });
}
