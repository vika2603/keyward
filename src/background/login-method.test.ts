import { expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { rememberLoginMethods } from "@/lib/settings"
import { loginHint, rememberLoginChoice, setLoginHint } from "./login-method"

it("keeps choices local to one origin and respects pinned and disabled preferences", async () => {
  fakeBrowser.reset()
  await rememberLoginMethods.setValue(true)
  const origin = "https://example.com"
  await rememberLoginChoice(origin, "Google")
  expect(await loginHint(origin)).toEqual({ method: "Google", pinned: false })
  for (const other of [
    "http://example.com",
    "https://example.com:8443",
    "https://www.example.com",
  ])
    expect(await loginHint(other)).toBeNull()
  expect(
    JSON.stringify(await fakeBrowser.storage.local.get(null)),
  ).not.toContain("example.com")
  await Promise.all([
    setLoginHint(origin, { method: "Apple", pinned: true }),
    rememberLoginChoice(origin, "SSO"),
  ])
  expect(await loginHint(origin)).toEqual({ method: "Apple", pinned: true })
  await setLoginHint(origin, "off")
  await rememberLoginChoice(origin, "password")
  expect(await loginHint(origin)).toBe("off")
  await setLoginHint(origin, null)
  expect(await loginHint(origin)).toBeNull()
})

it("requires opt-in for automatic and manual choices, even after a page was already open", async () => {
  fakeBrowser.reset()
  const origin = "https://example.org"
  expect(await rememberLoginMethods.getValue()).toBe(false)
  await rememberLoginChoice(origin, "Apple")
  await setLoginHint(origin, { method: "Google", pinned: true })
  await rememberLoginMethods.setValue(true)
  expect(await loginHint(origin)).toBeNull()
  await rememberLoginChoice(origin, "password")
  await rememberLoginMethods.setValue(false)
  expect(await loginHint(origin)).toBeNull()
  await rememberLoginChoice(origin, "Microsoft")
  await rememberLoginMethods.setValue(true)
  expect(await loginHint(origin)).toEqual({ method: "password", pinned: false })
})
