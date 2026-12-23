import type { Page, Worker } from "playwright-core"
import { expect, it } from "vitest"
import {
  ABSENCE_WAIT_MS,
  clickOverlay,
  type ExtensionHarness,
  launchExtension,
  promptHeading,
  savePromptClosed,
} from "./harness"
import { startMockBitwarden } from "./mock-bitwarden"
import { SLOW_REPLY_MS, startTestSite } from "./test-site"

/** Stop only Keyward's worker in the disposable profile. Chrome can reuse its CDP
 * target ID, so verify a fresh execution context after the page wakes the worker. */
async function restartWorker(
  extension: ExtensionHarness,
  page: Page,
  worker: Worker,
) {
  const session = await extension.context.newCDPSession(page)
  const previous = await worker.evaluate(() => {
    performance.mark("before-restart")
    return performance.timeOrigin
  })
  try {
    const running = (await session.send("Target.getTargets")).targetInfos.find(
      (each) => each.type === "service_worker" && each.url === worker.url(),
    )
    if (!running) throw new Error("Keyward worker not running")
    await session.send("Target.closeTarget", { targetId: running.targetId })
  } finally {
    await session.detach()
  }

  await page.reload({ waitUntil: "networkidle" })
  const current = extension.context
    .serviceWorkers()
    .find((each) => each.url() === worker.url())
  if (!current) throw new Error("Keyward worker did not wake")
  const fresh = await current.evaluate(() => ({
    started: performance.timeOrigin,
    marks: performance.getEntriesByName("before-restart").length,
  }))
  expect(fresh.started).toBeGreaterThan(previous)
  expect(fresh.marks).toBe(0)
  return current
}

/** Read the visible count for the test tab, including after Chrome has replaced the worker. */
async function badge(worker: Worker, url: string) {
  return worker.evaluate(async (address) => {
    const { tabs, action } = (
      globalThis as unknown as {
        chrome: {
          tabs: {
            query(filter: object): Promise<{ id?: number; url?: string }[]>
          }
          action: { getBadgeText(details: { tabId: number }): Promise<string> }
        }
      }
    ).chrome
    const tabId = (await tabs.query({})).find((tab) => tab.url === address)?.id
    return tabId === undefined ? null : action.getBadgeText({ tabId })
  }, url)
}

it("restores a pending save across worker restarts, including a lost create reply, without duplicating the login", async () => {
  const site = await startTestSite()
  const server = await startMockBitwarden()
  const extension = await launchExtension()
  try {
    server.reset({ ciphers: [] })
    await extension.seedBitwarden({
      server,
      settings: { loginCountBadge: true },
    })
    const page = await extension.context.newPage()
    const username = "restart@example.test"
    const password = "Worker-Test-4321"
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    await page.locator("#username").fill(username)
    await page.locator("#password").fill(password)
    await page.locator("#submit-ok").click()
    const frame = page.frameLocator('iframe[src*="save-prompt.html"]')
    const heading = promptHeading(frame, "Save this login?")
    const save = frame.getByRole("button", { name: "Save", exact: true })
    await heading.waitFor({ timeout: 5000 })

    const worker = await restartWorker(extension, page, extension.serviceWorker)
    await heading.waitFor({ timeout: 5000 })
    expect(await frame.getByLabel("Username").inputValue()).toBe(username)
    expect(server.state.ciphers).toHaveLength(0)

    // Interrupt the request after the server stores the login but before the worker sees a reply.
    server.failNext({
      method: "POST",
      path: "/api/ciphers",
      kind: "hangAfterCreate",
    })
    await clickOverlay(frame, save)
    await expect
      .poll(() => server.state.ciphers.length, { timeout: 5000 })
      .toBe(1)
    const resumed = await restartWorker(extension, page, worker)
    await heading.waitFor({ timeout: 5000 })
    await clickOverlay(frame, save)
    await savePromptClosed(page)
    expect(server.state.ciphers).toHaveLength(1)

    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    await expect
      .poll(() => badge(resumed, page.url()), { timeout: 5000 })
      .toBe("1")
    await page.locator("#password").click()
    const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
    await menu
      .getByRole("menuitem")
      .filter({ hasText: username })
      .click({ timeout: 5000 })
    await expect
      .poll(() => page.locator("#password").inputValue(), { timeout: 3000 })
      .toBe(password)
    expect(await page.locator("#username").inputValue()).toBe(username)
  } finally {
    await extension.close()
    await server.close()
    await site.close()
  }
})

it("still sees a slow refusal when the worker restarted while the user typed", async () => {
  const site = await startTestSite()
  const server = await startMockBitwarden()
  const extension = await launchExtension()
  try {
    server.reset({ ciphers: [] })
    await extension.seedBitwarden({ server })
    const page = await extension.context.newPage()
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    await page.evaluate(() => {
      const send = window.fetch
      window.fetch = (path, init) => send(`${path}-slow`, init)
    })
    await page.locator("#fail-user").click()
    await page.keyboard.type("restart@example.test")
    await page.locator("#fail-pass").click()
    await page.keyboard.type("Wrong-Pass-4321")
    // Another page wakes the worker, which had stopped with the login page still open.
    const other = await extension.context.newPage()
    await other.goto(`${site.origin}/login`)
    await restartWorker(extension, other, extension.serviceWorker)
    // Longer than a worker watches requests that no login form asked for.
    await other.waitForTimeout(6000)
    await other.close()
    await page.locator("#submit-fail").click()
    await page.waitForTimeout(SLOW_REPLY_MS + ABSENCE_WAIT_MS)
    expect(await page.locator('iframe[src*="save-prompt.html"]').count()).toBe(
      0,
    )
  } finally {
    await extension.close()
    await server.close()
    await site.close()
  }
})
