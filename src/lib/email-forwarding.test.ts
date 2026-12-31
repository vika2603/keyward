import { describe, expect, it, vi } from "vitest"
import { expectErrorCode } from "@/lib/test-support"
import {
  DEFAULT_BASE_URLS,
  FORWARDING_SERVICES,
  isForwardingService,
  needsForwardingDomain,
  SERVICE_NAMES,
} from "./email-forwarding"
import { createForwardedAlias } from "./email-forwarding-api"

it("keeps the service order and settings requirements aligned with display names", () => {
  expect(SERVICE_NAMES).toEqual([
    ["simplelogin", "SimpleLogin"],
    ["addyio", "Addy.io"],
    ["fastmail", "Fastmail Masked Email"],
    ["firefoxRelay", "Firefox Relay"],
    ["duckduckgo", "DuckDuckGo Email Protection"],
    ["forwardEmail", "ForwardEmail"],
  ])
  expect(FORWARDING_SERVICES).toEqual(SERVICE_NAMES.map(([id]) => id))
  expect(FORWARDING_SERVICES.filter(needsForwardingDomain)).toEqual([
    "addyio",
    "forwardEmail",
  ])
  expect(DEFAULT_BASE_URLS).toEqual({
    simplelogin: "https://app.simplelogin.io",
    addyio: "https://app.addy.io",
  })
  expect(isForwardingService("constructor")).toBe(false)
  expect(isForwardingService(["addyio"])).toBe(false)
})

describe("email forwarding aliases", () => {
  it.each([
    [401, "alias.auth"],
    [403, "alias.auth"],
    [429, "alias.rate"],
    [500, "alias.response"],
  ] as const)(
    "distinguishes provider status %i without retrying",
    async (status, code) => {
      const request = vi.fn(
        async () => new Response("provider detail", { status }),
      )
      vi.stubGlobal("fetch", request)
      await expect(
        createForwardedAlias({ service: "duckduckgo", apiKey: "test-key" }),
      ).rejects.toMatchObject({ code })
      expect(request).toHaveBeenCalledOnce()
    },
  )
  it("does not return malformed aliases or follow redirects", async () => {
    const request = vi.fn(async () =>
      Response.json({ address: "two@@example.test" }),
    )
    vi.stubGlobal("fetch", request)
    await expectErrorCode(
      createForwardedAlias({ service: "duckduckgo", apiKey: "test-key" }),
      "alias.response",
    )
    expect(request).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        method: "POST",
        headers: { Authorization: "Bearer test-key" },
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        signal: expect.any(AbortSignal),
      }),
    )
    expect(vi.mocked(fetch).mock.calls[0]?.[1]).not.toHaveProperty("body")
  })

  it("reports interrupted response reads as network errors without retrying", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error("interrupted"))
      },
    })
    const request = vi.fn(async () => new Response(stream))
    vi.stubGlobal("fetch", request)
    await expectErrorCode(
      createForwardedAlias({ service: "duckduckgo", apiKey: "sample" }),
      "network",
    )
    expect(request).toHaveBeenCalledOnce()
  })

  it("does not retry after a timeout", async () => {
    const controller = new AbortController()
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValueOnce(controller.signal)
    const request = vi.fn(async () => {
      controller.abort()
      throw new Error("aborted")
    })
    vi.stubGlobal("fetch", request)
    try {
      await expectErrorCode(
        createForwardedAlias({ service: "duckduckgo", apiKey: "test-key" }),
        "alias.timeout",
      )
      expect(timeout).toHaveBeenCalledWith(15_000)
      expect(request).toHaveBeenCalledOnce()
    } finally {
      timeout.mockRestore()
    }
  })

  it("creates aliases via SimpleLogin (including custom baseUrl)", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ email: "shop.abc@simplelogin.co" }),
    )
    vi.stubGlobal("fetch", fetchMock)

    const alias = await createForwardedAlias({
      service: "simplelogin",
      apiKey: "sl-key",
      baseUrl: "https://sl.selfhosted.test/",
      website: "shop.example",
    })
    expect(alias).toBe("shop.abc@simplelogin.co")
    expect(fetchMock).toHaveBeenCalledWith(
      "https://sl.selfhosted.test/api/alias/random/new?hostname=shop.example",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authentication: "sl-key" }),
      }),
    )
  })

  it("creates aliases via Addy.io and validates required domain", async () => {
    await expectErrorCode(
      createForwardedAlias({ service: "addyio", apiKey: "addy-key" }),
      "invalidInput",
    )

    const fetchMock = vi.fn(async () =>
      Response.json({ data: { email: "rand@user.anonaddy.com" } }),
    )
    vi.stubGlobal("fetch", fetchMock)
    const alias = await createForwardedAlias({
      service: "addyio",
      apiKey: "addy-key",
      domain: "user.anonaddy.com",
    })
    expect(alias).toBe("rand@user.anonaddy.com")
  })

  it("creates aliases via Fastmail JMAP Masked Email", async () => {
    const fetchMock = vi.fn(async (url: string | URL) => {
      if (String(url).includes("/jmap/session")) {
        return Response.json({
          apiUrl: "https://api.fastmail.com/jmap/api/",
          primaryAccounts: {
            "https://www.fastmail.com/dev/maskedemail": "u123",
          },
        })
      }
      return Response.json({
        methodResponses: [
          [
            "MaskedEmail/set",
            {
              created: {
                "keyward-alias": { email: "masked.xyz@fastmail.com" },
              },
            },
            "0",
          ],
        ],
      })
    })
    vi.stubGlobal("fetch", fetchMock)
    const alias = await createForwardedAlias({
      service: "fastmail",
      apiKey: "fm-token",
      website: "news.example",
    })
    expect(alias).toBe("masked.xyz@fastmail.com")
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [session, create] = vi.mocked(fetch).mock.calls
    expect(session).toEqual([
      "https://api.fastmail.com/jmap/session",
      expect.objectContaining({
        method: "GET",
        headers: {
          Authorization: "Bearer fm-token",
          "Content-Type": "application/json",
        },
      }),
    ])
    expect(session?.[1]).not.toHaveProperty("body")
    expect(create?.[0]).toBe("https://api.fastmail.com/jmap/api/")
    expect(create?.[1]?.method).toBe("POST")
    expect(JSON.parse(String(create?.[1]?.body))).toMatchObject({
      methodCalls: [
        [
          "MaskedEmail/set",
          {
            accountId: "u123",
            create: {
              "keyward-alias": {
                state: "enabled",
                forDomain: "news.example",
                description: "Generated for news.example",
              },
            },
          },
          "0",
        ],
      ],
    })
  })

  it("creates aliases via Firefox Relay, DuckDuckGo, and ForwardEmail", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const target = String(url)
        if (target.includes("relay.firefox.com"))
          return Response.json({ full_address: "abc@mozmail.com" })
        if (target.includes("quack.duckduckgo.com"))
          return Response.json({ address: "quack-123" })
        return Response.json({ name: "fe-alias" })
      }),
    )

    expect(
      await createForwardedAlias({
        service: "firefoxRelay",
        apiKey: "ff-token",
      }),
    ).toBe("abc@mozmail.com")
    expect(
      await createForwardedAlias({
        service: "duckduckgo",
        apiKey: "ddg-token",
      }),
    ).toBe("quack-123@duck.com")
    expect(
      await createForwardedAlias({
        service: "forwardEmail",
        apiKey: "fe-key",
        domain: "my.example",
      }),
    ).toBe("fe-alias@my.example")
  })

  it("does not invent an address if ForwardEmail did not confirm creation", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({})),
    )
    await expectErrorCode(
      createForwardedAlias({
        service: "forwardEmail",
        domain: "my.example",
        apiKey: "test",
      }),
      "alias.response",
    )
  })

  it("sends the API key to a self-hosted server only over HTTPS, or HTTP on this computer", async () => {
    const fetch = vi.fn(async () =>
      Response.json({ email: "alias@sl.example" }),
    )
    vi.stubGlobal("fetch", fetch)
    await expectErrorCode(
      createForwardedAlias({
        service: "simplelogin",
        apiKey: "sl-key",
        baseUrl: "http://sl.example",
      }),
      "invalidSite",
    )
    expect(fetch).not.toHaveBeenCalled()
    await createForwardedAlias({
      service: "simplelogin",
      apiKey: "sl-key",
      baseUrl: "http://localhost:7777",
    })
    expect(fetch).toHaveBeenCalledOnce()
  })
})
