import { expect, it } from "vitest"
import { clickOverlay, launchExtension } from "./harness"
import { startTestSite } from "./test-site"

/** Simulate only the Apple results in extension views. Keep the field, overlay token,
 * popup routing, storage notification, focus restoration and close action in Chromium. */
function simulatePairing(extensionId: string) {
  if (
    location.protocol !== "chrome-extension:" ||
    location.host !== extensionId
  )
    return
  if (!["/inline-menu.html", "/popup.html"].includes(location.pathname)) return
  const { runtime, storage } = (
    globalThis as unknown as {
      chrome: {
        runtime: {
          sendMessage: (message: { type: string }) => Promise<unknown>
        }
        storage: {
          local: {
            get: (key: string) => Promise<Record<string, unknown>>
            set: (fields: Record<string, unknown>) => Promise<void>
          }
        }
      }
    }
  ).chrome
  const send = runtime.sendMessage.bind(runtime)
  runtime.sendMessage = async (message) => {
    if (message.type === "apple.startPairing")
      return { ok: true, value: { phase: "awaitingCode" } }
    if (message.type === "apple.submitCode") {
      await storage.local.set({
        "test.paired": true,
        "sources.changedAt": Date.now(),
      })
      return { ok: true, value: { phase: "paired" } }
    }
    if (message.type !== "menu.state") return send(message)
    const paired =
      (await storage.local.get("test.paired"))["test.paired"] === true
    const login = { id: "synthetic", username: "", title: "Regression router" }
    return {
      ok: true,
      value: {
        host: "127.0.0.1",
        kind: "login",
        vaults: [
          {
            id: "apple",
            kind: "apple",
            label: "Passwords",
            status: paired ? "ready" : "locked",
            logins: paired ? [login] : [],
          },
        ],
      },
    }
  }
}

it("returns to the original password field after pairing without filling it", async () => {
  const extension = await launchExtension()
  const site = await startTestSite()
  try {
    await extension.clearStorage({ appleEnabled: true })
    await extension.context.addInitScript(
      simulatePairing,
      extension.extensionId,
    )
    const page = await extension.context.newPage()
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    const password = page.locator("#password")
    await password.click()
    const frame = page.frameLocator('iframe[src*="inline-menu.html"]')
    await clickOverlay(
      frame,
      frame.getByRole("menuitem", { name: /Pair Passwords/ }),
    )
    const popup = await extension.openRequestedPopup("connect")
    const closed = popup.waitForEvent("close", { timeout: 8000 })
    await popup.locator("input").fill("123456", { timeout: 5000 })
    await closed
    // The account must actually be selectable, not just present behind the loading rows.
    await frame
      .getByText("Regression router")
      .click({ trial: true, timeout: 5000 })
    await expect
      .poll(() => password.evaluate((node) => node === document.activeElement))
      .toBe(true)
    expect(await password.inputValue()).toBe("")
    expect(await page.locator("#username").inputValue()).toBe("")
    await password.press("Escape")
    await page
      .locator('iframe[src*="inline-menu.html"]')
      .waitFor({ state: "detached", timeout: 5000 })
  } finally {
    await extension.close()
    await site.close()
  }
})
