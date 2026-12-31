import { afterEach, describe, expect, it, vi } from "vitest"
import { expectErrorCode } from "@/lib/test-support"
import { sharedActivity } from "./activity-details"
import { bitwardenHttpActivity } from "./activity-http"
import { utf8 } from "./bytes"
import type { Activity } from "./diagnostics"
import { createForwardedAlias } from "./email-forwarding-api"
import { BitwardenApi } from "./providers/bitwarden/api"
import { serverUrls } from "./providers/bitwarden/server"
import { BitwardenTransport } from "./providers/bitwarden/transport"
import { checkPasswordBreach } from "./security-check"

const { begin, finish } = vi.hoisted(() => {
  const complete = vi.fn()
  return {
    begin: vi.fn((_activity: Activity) => ({ finish: complete })),
    finish: complete,
  }
})
vi.mock("@/lib/diagnostics", () => ({ diagnostics: { enabled: true, begin } }))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const urls = serverUrls("https://private.example.test/custom")
const api = new BitwardenApi(urls)

it("reports only a fixed operation and HTTP outcome when debugging is enabled", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ name: "private-reply" })),
  )
  await api.updateFolder("private-token", "private-id", "private-name")

  expect(begin.mock.calls).toStrictEqual([
    [
      {
        channel: "http",
        source: "bitwarden",
        method: "PUT",
        operation: "folder.update",
        params: {
          route: "api/folders/:id",
          hasBody: true,
          hasQuery: false,
          timeoutMs: 20_000,
        },
      },
    ],
  ])
  expect(finish.mock.calls).toStrictEqual([
    [
      {
        status: "ok",
        httpStatus: 200,
        result: { headersMs: expect.any(Number) },
      },
    ],
  ])
})

describe("HTTP diagnostics", () => {
  it("recognizes sync queries, organization creation and encoded IDs by method", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({})),
    )
    await new BitwardenTransport(urls).sendJson(
      "api",
      "/sync?query=private",
      {
        headers: { "X-Fixture": "private-header" },
      },
      73,
    )
    await api.createOrganizationCipher("sample", {}, ["private"])
    await api.updateCipher("sample", "create", {})
    await api.cipherDetails("sample", "private/item?query")
    expect(
      begin.mock.calls.map(([{ operation, params, parentId }]) => [
        operation,
        params?.route,
        params?.hasQuery,
        params?.hasBody,
        parentId,
      ]),
    ).toStrictEqual([
      ["vault.sync", "api/sync", true, false, 73],
      [
        "cipher.createOrganization",
        "api/ciphers/create",
        false,
        true,
        undefined,
      ],
      ["cipher.update", "api/ciphers/:id", false, true, undefined],
      ["cipher.details", "api/ciphers/:id/details", false, false, undefined],
    ])
    expect(JSON.stringify(begin.mock.calls)).not.toContain("private")
  })

  it("only accepts matching service and method templates when producing a route", () => {
    for (const meta of [
      bitwardenHttpActivity("identity", "/sync", "GET", false, 20_000),
      bitwardenHttpActivity("api", "/sync", "POST", true, 20_000),
      bitwardenHttpActivity(
        "api",
        "/ciphers/private/unknown",
        "GET",
        false,
        20_000,
      ),
    ]) {
      expect(meta.operation).toBe("bitwarden.request")
      expect(meta.params).not.toHaveProperty("route")
    }
    const { params } = bitwardenHttpActivity(
      "api",
      "/folders/private#fragment?ignored",
      "DELETE",
      false,
      20_000,
    )
    expect(params.hasQuery).toBe(false)
    expect(sharedActivity.project(params)).toEqual({
      route: "api/folders/:id",
    })
    expect(sharedActivity.project({ route: "api/folders/private" })).toEqual({})
  })

  it("measures header arrival independently of reading the response body", async () => {
    let now = 100
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now)
    vi.stubGlobal("fetch", async () => {
      now += 25
      const body = new ReadableStream(
        {
          pull(controller) {
            now += 500
            controller.enqueue(utf8("{}"))
            controller.close()
          },
        },
        { highWaterMark: 0 },
      )
      return new Response(body, {
        headers: {
          "Content-Type": "application/json",
          "X-Fixture": "private-response",
        },
      })
    })
    try {
      await api.sync("private")
    } finally {
      clock.mockRestore()
    }
    expect(now).toBe(625)
    expect(finish).toHaveBeenCalledExactlyOnceWith({
      status: "ok",
      httpStatus: 200,
      result: { headersMs: 25 },
    })
  })

  it("never reports unknown routes, query strings or server error text", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ message: "private" }, { status: 502 })),
    )
    await expect(
      new BitwardenTransport(urls).sendJson("api", "/other/private?q=private"),
    ).rejects.toMatchObject({ status: 502 })
    expect(begin.mock.calls).toStrictEqual([
      [
        {
          channel: "http",
          source: "bitwarden",
          operation: "bitwarden.request",
          method: "GET",
          params: { hasQuery: true, hasBody: false, timeoutMs: 20_000 },
        },
      ],
    ])
    expect(finish.mock.calls).toStrictEqual([
      [
        {
          status: "error",
          httpStatus: 502,
          error: "http",
          result: { headersMs: expect.any(Number) },
        },
      ],
    ])
  })

  it("waits for the sync body and reports a stalled read once", async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(new ReadableStream(), {
            headers: { "Content-Type": "application/json" },
          }),
      ),
    )
    const settled = api.sync("private").catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(19_999)
    expect(finish).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(await settled).toMatchObject({ code: "network" })
    expect(finish.mock.calls).toStrictEqual([
      [
        {
          status: "error",
          error: "timeout",
          httpStatus: 200,
          result: { headersMs: 0 },
        },
      ],
    ])
  })

  it("omits self-hosted alias settings and breach check prefixes", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(new Response("not JSON"))
      .mockResolvedValueOnce(new Response(""))
    vi.stubGlobal("fetch", request)
    await expectErrorCode(
      createForwardedAlias(
        {
          service: "simplelogin",
          apiKey: "private",
          website: "private.test",
          baseUrl: urls.base,
        },
        42,
      ),
      "alias.response",
    )
    await checkPasswordBreach("synthetic", 77)
    expect(begin.mock.calls).toStrictEqual([
      [
        {
          channel: "http",
          source: "aliases",
          parentId: 42,
          operation: "SimpleLogin",
          method: "POST",
        },
      ],
      [
        {
          channel: "http",
          source: "breach",
          parentId: 77,
          operation: "password.range",
          method: "GET",
        },
      ],
    ])
    expect(finish.mock.calls).toStrictEqual([
      [
        {
          status: "error",
          error: "invalidResponse",
          httpStatus: 200,
          result: { headersMs: expect.any(Number) },
        },
      ],
      [
        {
          status: "ok",
          httpStatus: 200,
          result: { headersMs: expect.any(Number) },
        },
      ],
    ])
  })

  it("skips inputs that make no request", async () => {
    const request = vi.fn()
    vi.stubGlobal("fetch", request)
    await checkPasswordBreach("")
    await expectErrorCode(
      createForwardedAlias({ service: "simplelogin", apiKey: "" }),
      "invalidInput",
    )
    expect(request).not.toHaveBeenCalled()
    expect(begin).not.toHaveBeenCalled()
  })
})
