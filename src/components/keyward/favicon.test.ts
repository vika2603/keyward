import { afterEach, expect, it, vi } from "vitest"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it("shares in-flight requests, remembers misses and evicts older entries", async () => {
  const { cachedFavicon, lookupFavicon } = await import("./favicon")
  const fetchIcon = vi.fn(async () => new Response("default"))
  vi.stubGlobal("fetch", fetchIcon)
  const first = lookupFavicon("first.invalid")
  expect(cachedFavicon("first.invalid")).toBeUndefined()
  expect(lookupFavicon("first.invalid")).toBe(first)
  expect(await first).toBeNull()
  expect(cachedFavicon("first.invalid")).toBeNull()
  const requests = fetchIcon.mock.calls.length
  await lookupFavicon("first.invalid")
  expect(fetchIcon).toHaveBeenCalledTimes(requests)
  for (let index = 0; index < 256; index++)
    await lookupFavicon(`site${index}.invalid`)
  expect(cachedFavicon("first.invalid")).toBeUndefined()
  expect(cachedFavicon("site255.invalid")).toBeNull()
})

it("retries after a failed browser lookup without contacting a website", async () => {
  const { lookupFavicon } = await import("./favicon")
  const fetchIcon = vi
    .fn(async (url: string) => {
      expect(url.startsWith("/_favicon/")).toBe(true)
      return new Response(url.includes("keyward.invalid") ? "default" : "found")
    })
    .mockRejectedValueOnce(new Error("unavailable"))
  vi.stubGlobal("fetch", fetchIcon)
  expect(await lookupFavicon("example.com")).toBeNull()
  expect(await lookupFavicon("example.com")).toContain("example.com")
})
