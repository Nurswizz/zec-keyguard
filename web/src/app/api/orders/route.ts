import { getOrders } from "#lib/server/index";
import { respond } from "#lib/server/http";
import { readFindings } from "#lib/server/validate";

export async function POST(request: Request) {
  return respond(201, async () => {
    const orders = getOrders();
    return orders.create(await readFindings(request));
  });
}
