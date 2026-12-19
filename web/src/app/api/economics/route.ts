import { connection } from "next/server";
import { getServices } from "#lib/server/index";
import { respond } from "#lib/server/http";

export async function GET() {
  await connection();
  return respond(200, () => getServices().economics.get());
}
