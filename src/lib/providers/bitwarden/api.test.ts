import { afterEach, describe, expect, it, vi } from "vitest"
import { BitwardenApi, NetworkError } from "./api"
import { serverUrls } from "./server"

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("BitwardenApi", () => {
  it("reports a request that never reached the server as a network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch")
      }),
    )
    const api = new BitwardenApi(serverUrls("https://vault.example.test"))
    await expect(api.sync("access-token")).rejects.toBeInstanceOf(NetworkError)
  })

  it("gives up on a server that does not answer and reports a network failure", async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit = {}) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener("abort", () =>
              reject(init.signal?.reason),
            )
          }),
      ),
    )
    const api = new BitwardenApi(serverUrls("https://vault.example.test"))
    const failure = api.sync("access-token")
    const settled = failure.catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await settled).toBeInstanceOf(NetworkError)
  })
})
