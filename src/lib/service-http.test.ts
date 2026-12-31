import { expect, it, vi } from "vitest"
import { fetchService } from "./service-http"

it("enforces the remote service policy and gives short requests a deadline", async () => {
  const request = vi.fn(async () => new Response())
  vi.stubGlobal("fetch", request)
  const timeout = vi.spyOn(AbortSignal, "timeout")
  const url = "https://api.example.test/info"
  await fetchService(url, {
    method: "GET",
    credentials: "include",
    redirect: "follow",
    cache: "default",
  })
  expect(timeout).toHaveBeenCalledWith(15_000)
  expect(request).toHaveBeenCalledWith(url, {
    method: "GET",
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    signal: timeout.mock.results[0]?.value,
  })
})

it("preserves a service-specific signal and sends the body only once", async () => {
  const request = vi.fn(async () => new Response())
  vi.stubGlobal("fetch", request)
  const timeout = vi.spyOn(AbortSignal, "timeout")
  const { signal } = new AbortController()
  const url = "https://api.example.test/update"
  await fetchService(url, { method: "POST", signal, body: "fixture" })
  expect(request).toHaveBeenCalledExactlyOnceWith(
    url,
    expect.objectContaining({ method: "POST", signal, body: "fixture" }),
  )
  expect(timeout).not.toHaveBeenCalled()
})
