import { afterEach, describe, expect, it, vi } from "vitest"
import { ApiError, BitwardenApi, NetworkError } from "./api"
import { serverUrls } from "./server"

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function replyWith(body: string, status: number): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(body, {
          status,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        }),
    ),
  )
}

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

  it("reports a successful reply whose JSON cannot be read as a network failure", async () => {
    replyWith("{not json", 200)
    const api = new BitwardenApi(serverUrls("https://vault.example.test"))
    await expect(api.sync("access-token")).rejects.toMatchObject({
      code: "network",
    })
  })

  it("reports an error reply whose JSON cannot be read by its status", async () => {
    replyWith("{not json", 502)
    const api = new BitwardenApi(serverUrls("https://vault.example.test"))
    const failure = api.sync("access-token")
    await expect(failure).rejects.toBeInstanceOf(ApiError)
    await expect(failure).rejects.toMatchObject({
      code: "bitwarden.api",
      status: 502,
    })
  })
})
