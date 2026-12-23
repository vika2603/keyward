import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  filledLoginMatching,
  forgetFill,
  isFilledPassword,
  rememberFill,
} from "./filled-logins"

const TAB = 4
const SITE = "example.com"
const PASSWORD = "{{SECRET_ggv3e2t4}}"

const isFilled = (password: string, site = SITE) =>
  isFilledPassword(TAB, site, "vault", "login", password)

beforeEach(async () => {
  fakeBrowser.reset()
  await rememberFill(TAB, SITE, "vault", "login", PASSWORD)
})

afterEach(() => {
  vi.useRealTimers()
})

it("tells the filled password from another one, for that login and site only", async () => {
  expect(await isFilled(PASSWORD)).toBe(true)
  expect(await isFilled("typed by hand")).toBe(false)
  expect(await isFilled(PASSWORD, "example.org")).toBeUndefined()
  expect(
    await isFilledPassword(TAB, SITE, "vault", "other", PASSWORD),
  ).toBeUndefined()
  expect(await filledLoginMatching(TAB, SITE, PASSWORD)).toEqual({
    vaultId: "vault",
    loginId: "login",
  })
})

it("still knows the fill after the worker restarted", async () => {
  vi.resetModules()
  const restarted = await import("./filled-logins")
  expect(
    await restarted.isFilledPassword(TAB, SITE, "vault", "login", PASSWORD),
  ).toBe(true)
})

it("keeps the password itself nowhere", async () => {
  const stored = JSON.stringify(await fakeBrowser.storage.session.get(null))
  expect(stored).toContain("vault")
  expect(stored).not.toContain(PASSWORD)
})

it("forgets the fill after five minutes and when the tab closes", async () => {
  vi.useFakeTimers({ now: Date.now() + 5 * 60_000 + 1000 })
  expect(await isFilled(PASSWORD)).toBeUndefined()
  vi.useRealTimers()
  await forgetFill(TAB)
  expect(await isFilled(PASSWORD)).toBeUndefined()
})
