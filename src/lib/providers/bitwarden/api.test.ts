import { describe, expect, it, vi } from "vitest"
import { ApiError, BitwardenApi, NetworkError } from "./api"
import { serverUrls } from "./server"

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
    const calls = vi.mocked(fetch).mock.calls
    expect(calls.map(([url]) => url)).toEqual([
      "https://vault.example.test/identity/accounts/webauthn/assertion-options",
      "https://vault.example.test/api/sync",
    ])
    for (const [, init] of calls) {
      expect(init).toMatchObject({
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
      })
      const headers = new Headers(init?.headers)
      expect(headers.get("Accept")).toBe("application/json")
      expect(headers.get("Bitwarden-Client-Name")).toBe("browser")
      expect(headers.get("Bitwarden-Client-Version")).toBe("2026.11.0")
      expect(headers.get("Device-Type")).toBe("2")
      expect(headers.has("Content-Type")).toBe(false)
    }
    expect(new Headers(calls[0]?.[1]?.headers).has("Authorization")).toBe(false)
    expect(new Headers(calls[1]?.[1]?.headers).get("Authorization")).toBe(
      "Bearer access-token",
    )
  })

  it("keeps custom endpoint paths and encodes each resource ID exactly once", async () => {
    replyWith("{}", 200)
    const api = new BitwardenApi(
      serverUrls("https://vault.example.test/app", {
        identity: "https://login.example.test/site/identity/",
        api: "https://data.example.test/proxy/api/",
      }),
    )
    const id = "id/with ?#%2F"
    await api.refreshToken("sample")
    await api.cipherDetails("sample", id)
    await api.changeCipherState("sample", id, "restore")
    await api.deleteCipher("sample", id)
    await api.updateFolder("sample", id, "folder")
    const calls = vi.mocked(fetch).mock.calls
    expect(calls.map(([url, init]) => [url, init?.method ?? "GET"])).toEqual([
      ["https://login.example.test/site/identity/connect/token", "POST"],
      [
        "https://data.example.test/proxy/api/ciphers/id%2Fwith%20%3F%23%252F/details",
        "GET",
      ],
      [
        "https://data.example.test/proxy/api/ciphers/id%2Fwith%20%3F%23%252F/restore",
        "PUT",
      ],
      [
        "https://data.example.test/proxy/api/ciphers/id%2Fwith%20%3F%23%252F",
        "DELETE",
      ],
      [
        "https://data.example.test/proxy/api/folders/id%2Fwith%20%3F%23%252F",
        "PUT",
      ],
    ])
  })

  it("preserves the prelogin, form and JSON encodings", async () => {
    replyWith("{}", 200)
    const api = new BitwardenApi(serverUrls("https://vault.example.test"))
    await api.prelogin("user@example.test")
    await api.refreshToken("sample")
    await api.createFolder("access-token", "folder")
    const requests = vi.mocked(fetch).mock.calls.map(([, init]) => init)
    expect(
      requests.map((init) => new Headers(init?.headers).get("Content-Type")),
    ).toEqual([
      "application/json",
      "application/x-www-form-urlencoded; charset=utf-8",
      "application/json; charset=utf-8",
    ])
    expect(requests[0]?.body).toBe('{"email":"user@example.test"}')
    expect(requests[1]?.body).toBeInstanceOf(URLSearchParams)
    expect(String(requests[1]?.body)).toBe(
      "grant_type=refresh_token&client_id=browser&refresh_token=sample",
    )
    expect(requests[2]?.body).toBe('{"name":"folder"}')
  })

  it("keeps an empty response distinct from invalid JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 204 })),
    )
    const api = new BitwardenApi(serverUrls("https://vault.example.test"))
    await expect(api.revisionDate("sample")).resolves.toBeNull()
    await expect(api.sync("sample")).rejects.toMatchObject({
      status: 204,
      code: "bitwarden.api",
      body: null,
    })
    replyWith("", 200)
    await expect(api.sync("sample")).rejects.toBeInstanceOf(NetworkError)
  })

  it.each([400, 401, 403])(
    "keeps the server message and token error classification for HTTP %i",
    async (status) => {
      const body = {
        error: "invalid_grant",
        errorModel: { message: "Test failure" },
      }
      replyWith(JSON.stringify(body), status)
      const api = new BitwardenApi(serverUrls("https://vault.example.test"))
      await expect(api.deleteFolder("sample", "folder")).rejects.toMatchObject({
        status,
        body,
        message: "Test failure",
        isAuthError: status !== 403,
      })
    },
  )

  it.each([200, 502])(
    "keeps the status of a stalled error body and times out a stalled text reply (%i)",
    async (status) => {
      vi.useFakeTimers()
      const cancel = vi.fn()
      const stream = new ReadableStream<Uint8Array>({ cancel })
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response(stream, {
              status,
              headers: { "Content-Type": "application/json" },
            }),
        ),
      )
      const api = new BitwardenApi(serverUrls("https://vault.example.test"))
      const failure = api
        .revisionDate("sample")
        .catch((error: unknown) => error)
      await vi.advanceTimersByTimeAsync(19_999)
      expect(cancel).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(cancel).toHaveBeenCalledOnce()
      if (status === 200) expect(await failure).toBeInstanceOf(NetworkError)
      else
        expect(await failure).toMatchObject({
          status,
          body: null,
          code: "bitwarden.api",
        })
    },
  )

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
