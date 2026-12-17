import type { Page, Worker } from "playwright-core"
import { expect, it } from "vitest"
import {
  clickOverlay,
  type ExtensionHarness,
  launchExtension,
  promptHeading,
  savePromptClosed,
} from "./harness"
import { startMockBitwarden } from "./mock-bitwarden"
import { startTestSite } from "./test-site"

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
