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
  it("keeps sign-in and sync requests on their configured endpoints", async () => {
    replyWith(JSON.stringify({ options: {}, token: "token" }), 200)
    const api = new BitwardenApi(serverUrls("https://vault.example.test"))
    await api.passkeyAssertionOptions()
    await api.sync("access-token")
    expect(fetch).toHaveBeenCalledTimes(2)
    for (const [, init] of vi.mocked(fetch).mock.calls) {
      expect(init).toMatchObject({ credentials: "omit", redirect: "error" })
    }
  })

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

  it("gives up on a reply whose body stops arriving and reports a network failure", async () => {
    vi.useFakeTimers()
    let request: RequestInit = {}
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"Ciphers": ['))
      },
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit = {}) => {
        request = init
        return new Response(stalled, {
          headers: { "Content-Type": "application/json" },
        })
      }),
    )
    const api = new BitwardenApi(serverUrls("https://vault.example.test"))
    const settled = api.sync("access-token").catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await settled).toBeInstanceOf(NetworkError)
    expect(request.signal?.aborted).toBe(true)
  })

  it("takes a reply with no content, which Chrome hands an empty body stream", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        const response = new Response(null, { status: 204 })
        Object.defineProperty(response, "body", {
          value: new ReadableStream<Uint8Array>({
            start: (controller) => controller.close(),
          }),
        })
        return response
      }),
    )
    const api = new BitwardenApi(serverUrls("https://vault.example.test"))
    await expect(
      api.deleteCipher("access-token", "cipher-1"),
    ).resolves.toBeUndefined()
  })

  it("reads a slow body to the end while its parts keep arriving", async () => {
    vi.useFakeTimers()
    const parts = ['{"Profile": {}, ', '"Folders": [], ', '"Ciphers": []}']
    const slow = new ReadableStream<Uint8Array>({
      async pull(controller) {
        await new Promise((resolve) => setTimeout(resolve, 15_000))
        const part = parts.shift()
        if (part === undefined) controller.close()
        else controller.enqueue(new TextEncoder().encode(part))
      },
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(slow, {
            headers: { "Content-Type": "application/json" },
          }),
      ),
    )
    const api = new BitwardenApi(serverUrls("https://vault.example.test"))
    const settled = api.sync("access-token").catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(90_000)
    expect(await settled).toEqual({ Profile: {}, Folders: [], Ciphers: [] })
  })

  it("reports a successful reply whose JSON cannot be read as a network failure", async () => {
    replyWith("{not json", 200)
    const api = new BitwardenApi(serverUrls("https://vault.example.test"))
    await expect(api.sync("access-token")).rejects.toMatchObject({
      code: "network",
    })
  })

  it("reports a successful reply whose JSON is not an object as a server error", async () => {
    replyWith("[]", 200)
    const api = new BitwardenApi(serverUrls("https://vault.example.test"))
    const failure = api.sync("access-token")
    await expect(failure).rejects.toBeInstanceOf(ApiError)
    await expect(failure).rejects.toMatchObject({
      code: "bitwarden.api",
      status: 200,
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

  it("reports a passkey sign-in reply without a challenge as a sign-in that did not finish", async () => {
    replyWith('{"options": null}', 200)
    const api = new BitwardenApi(serverUrls("https://vault.example.test"))
    await expect(api.passkeyAssertionOptions()).rejects.toMatchObject({
      code: "bitwarden.signInFailed",
    })
  })
})
