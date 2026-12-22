import { once } from "node:events"
import type { Server } from "node:http"

/** Use an ephemeral loopback port and propagate bind errors instead of timing out in beforeAll. */
export async function listenOnLoopback(server: Server): Promise<number> {
  await once(server.listen(0, "127.0.0.1"), "listening")
  const address = server.address()
  if (!address || typeof address === "string")
    throw new Error("Expected a local TCP address")
  return address.port
}
