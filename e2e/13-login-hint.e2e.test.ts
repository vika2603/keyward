import { expect, it } from "vitest"
import { launchExtension, openPopupWindow } from "./harness"
import { startMockBitwarden } from "./mock-bitwarden"
import { startTestSite } from "./test-site"

it("remembers a sign-in choice, preserves manual choices, clears and disables them", async () => {
  const site = await startTestSite()
  const server = await startMockBitwarden()
  const extension = await launchExtension()
  try {
    // Report which interaction stalled instead of exhausting the whole test timeout.
    extension.context.setDefaultTimeout(4000)
    await extension.seedBitwarden({ server })
    const page = await extension.context.newPage()
    await page.setViewportSize({ width: 480, height: 540 })
    await page.emulateMedia({ colorScheme: "light" })
    const url = `${site.origin}/choose`
    await page.route(url, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html>
  <style>body{font:16px system-ui;margin:36px auto;width:340px;color:#21252b}button,input{display:block;box-sizing:border-box;width:100%;height:42px;border-radius:7px;border:1px solid #ccd4df;margin:12px 0;font:inherit;color:inherit}button{background:#f6f8fa;cursor:pointer}button[type=submit]{background:#22863a;color:white}h2{text-align:center}</style>
  <h2>Sign in</h2>
  <form onsubmit="return false"><label>Username<input autocomplete=username></label><label>Password<input type=password autocomplete=current-password></label><button type=submit>Sign in</button></form>
  <hr><button>Continue with passkey</button><button><span>Continue with Google</span></button><button>Continue with Apple</button>`,
      }),
    )
    await page.goto(url, { waitUntil: "networkidle" })
    await page.bringToFront()
    const hint = page.locator("keyward-login-hint")
    const reload = () => page.reload({ waitUntil: "networkidle" })
    const check = async (text: string) => {
      await hint.waitFor({ state: "visible", timeout: 3000 })
      const button = await page
        .getByRole("button", { name: text, exact: true })
        .boundingBox()
      const box = await hint.boundingBox()
      expect(box?.y).toBeCloseTo((button?.y ?? 0) - 8, 0)
    }
    const settings = await extension.openExtensionPage("options.html#general")
    await settings.setViewportSize({ width: 1280, height: 1100 })
    const toggle = settings.getByRole("switch", {
      name: "Remember sign-in methods",
    })
    await toggle.waitFor({ timeout: 3000 })
    expect(await toggle.getAttribute("aria-checked")).toBe("false")
    await page.bringToFront()
    await page.locator("span").click()
    await reload()
    expect(await hint.count()).toBe(0)
    await settings.bringToFront()
    await toggle.click({ timeout: 3000 })
    const corners = settings.getByLabel("Badge position")
    await corners.waitFor({ timeout: 3000 })
    await page.bringToFront()
    await reload()
    expect(await hint.count()).toBe(0)
    await page.locator("span").click()
    await reload()
    await check("Continue with Google")
    // Check the actual pixels inside the closed shadow root. Keep the page
    // background fixed so a change can only come from the badge itself.
    const badgeColor = async () => {
      const png = await hint.screenshot({ timeout: 2000 })
      return page.evaluate(async (data) => {
        const image = await createImageBitmap(
          new Blob([Uint8Array.fromBase64(data)], { type: "image/png" }),
        )
        const canvas = new OffscreenCanvas(image.width, image.height)
        const context = canvas.getContext("2d")
        if (!context) throw new Error("No canvas")
        context.drawImage(image, 0, 0)
        const pixels = context.getImageData(
          0,
          0,
          image.width,
          image.height,
        ).data
        const counts = new Map<string, number>()
        for (let i = 0; i < pixels.length; i += 4) {
          const color = pixels.slice(i, i + 3).join(",")
          counts.set(color, (counts.get(color) ?? 0) + 1)
        }
        return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]
      }, png.toString("base64"))
    }
    const light = "255,243,236",
      dark = "56,41,35"
    expect(await badgeColor()).toBe(light)
    const initial = await hint.elementHandle()
    if (process.env.KEYWARD_UI_SHOTS_DIR)
      await page.screenshot({
        path: `${process.env.KEYWARD_UI_SHOTS_DIR}/login-method.png`,
      })
    await page.emulateMedia({ colorScheme: "dark" })
    await expect.poll(badgeColor).toBe(dark)
    expect(await initial?.evaluate((node) => node.isConnected)).toBe(true)
    if (process.env.KEYWARD_UI_SHOTS_DIR) {
      const style = await page.addStyleTag({
        content:
          "body{background:#15171b;color:#eee}button,input{background:#282c33;border-color:#484e58}",
      })
      await page.screenshot({
        path: `${process.env.KEYWARD_UI_SHOTS_DIR}/login-method-dark.png`,
      })
      await style.evaluate((node) => {
        node.parentNode?.removeChild(node)
      })
    }
    await page.emulateMedia({ colorScheme: "light" })
    await expect.poll(badgeColor).toBe(light)
    const themes = settings.getByLabel("Theme", { exact: true })
    await themes.locator('[data-value="dark"]').click({ timeout: 3000 })
    await expect.poll(badgeColor).toBe(dark)
    await themes.locator('[data-value="light"]').click({ timeout: 3000 })
    await page.emulateMedia({ colorScheme: "dark" })
    await expect.poll(badgeColor).toBe(light)
    await themes.locator('[data-value="system"]').click({ timeout: 3000 })
    await expect.poll(badgeColor).toBe(dark)
    await page.emulateMedia({ colorScheme: "light" })
    const google = await page
      .getByRole("button", { name: "Continue with Google" })
      .boundingBox()
    if (!google) throw new Error("Missing button")
    for (const corner of [
      "bottom-left",
      "bottom-right",
      "top-left",
      "top-right",
    ]) {
      await corners.locator(`[data-value="${corner}"]`).click({ timeout: 3000 })
      await expect
        .poll(async () => {
          const box = await hint.boundingBox()
          if (!box) return false
          const x = corner.endsWith("left")
            ? google.x + 6
            : google.x + google.width - box.width - 6
          const y =
            google.y - 8 + (corner.startsWith("bottom") ? google.height : 0)
          return Math.abs(box.x - x) < 1 && Math.abs(box.y - y) < 1
        })
        .toBe(true)
    }
    // A portal outside the button wrapper has no box of its own, and the
    // site badge ignores pointer events. Hit testing alone cannot see it.
    await page.evaluate(({ x, y, width }) => {
      const portal = document.createElement("div")
      portal.id = "login-portal"
      portal.style.display = "contents"
      const label = document.createElement("span")
      label.style.cssText = `position:fixed;left:${x + width - 59}px;top:${y - 9}px;pointer-events:none;border:1px solid #ddd;border-radius:12px;background:white;color:#666;font:500 11px/15px system-ui;padding:0 6px`
      label.textContent = "Last used"
      portal.append(label)
      document.body.append(portal)
    }, google)
    const siteBadge = page.locator("#login-portal span")
    await hint.waitFor({ state: "hidden", timeout: 2000 })
    await siteBadge.evaluate((node) => {
      node.textContent = "New"
    })
    await expect
      .poll(async () => (await hint.boundingBox())?.x)
      .toBeCloseTo(google.x + 6, 0)
    await siteBadge.evaluate((node) => {
      node.textContent = "上次使用"
    })
    await hint.waitFor({ state: "hidden", timeout: 2000 })
    await siteBadge.evaluate((node) => {
      node.style.top = "4px"
    })
    await check("Continue with Google")
    await page.locator("#login-portal").evaluate((node) => node.remove())
    const pseudo = await page.addStyleTag({
      content: `
      button:has(span) { position:relative }
      button:has(span)::after { content:"Last used";position:absolute;right:0;top:-9px;pointer-events:none }
    `,
    })
    await hint.waitFor({ state: "hidden", timeout: 2000 })
    await pseudo.evaluate((node) => {
      node.parentNode?.removeChild(node)
    })
    await check("Continue with Google")
    // Even a non-interactive label outside the button can overlap the badge.
    await page.evaluate(({ x, y, width }) => {
      const label = document.createElement("span")
      label.id = "existing-badge"
      label.style.cssText = `position:fixed;left:${x + width - 52}px;top:${y - 7}px;width:8px;height:5px;pointer-events:none;background:red`
      document.body.append(label)
    }, google)
    await expect
      .poll(async () => (await hint.boundingBox())?.x)
      .toBeCloseTo(google.x + 6, 0)
    await page.locator("#existing-badge").evaluate((node) => {
      node.style.display = "none"
    })
    await expect
      .poll(async () => (await hint.boundingBox())?.x ?? 0)
      .toBeGreaterThan(google.x + google.width / 2)
    await page.locator("#existing-badge").evaluate((node) => node.remove())
    const button = page.getByRole("button", { name: "Continue with Google" })
    await button.evaluate((node) => {
      node.style.position = "relative"
      for (const side of ["left", "right"]) {
        const icon = document.createElement("i")
        icon.style.cssText = `position:absolute;${side}:17px;top:0;width:14px;height:14px;background:red;pointer-events:none`
        node.append(icon)
      }
    })
    await expect
      .poll(async () => (await hint.boundingBox())?.y)
      .toBeCloseTo(google.y + google.height - 8, 0)
    await button.evaluate((node) => {
      for (const icon of node.querySelectorAll("i")) icon.style.height = "100%"
    })
    await hint.waitFor({ state: "hidden", timeout: 3000 })
    await button.evaluate((node) => {
      for (const icon of node.querySelectorAll("i")) icon.remove()
    })
    await check("Continue with Google")
    await settings.bringToFront()
    await toggle.click()
    await corners.waitFor({ state: "hidden" })
    await hint.waitFor({ state: "detached", timeout: 3000 })
    await page.bringToFront()
    await page.getByText("Continue with Apple").click()
    await settings.bringToFront()
    await toggle.click()
    await corners.waitFor()
    await check("Continue with Google")
    await settings
      .getByRole("button", { name: "Clear all choices" })
      .press("Enter")
    await settings
      .getByRole("alertdialog")
      .getByRole("button", { name: "Clear all choices" })
      .press("Enter", { timeout: 3000 })
    await hint.waitFor({ state: "detached", timeout: 3000 })
    await page.bringToFront()
    const popup = await openPopupWindow(extension, "popup.html", 380, 600)
    await popup.setViewportSize({ width: 380, height: 600 })
    const open = async () => {
      await popup.bringToFront()
      await popup
        .getByRole("button", { name: "Keyward menu" })
        .click({ timeout: 3000 })
      await popup
        .getByRole("menuitem", { name: "Sign-in method" })
        .click({ timeout: 3000 })
      await popup.locator("select:enabled").waitFor({ timeout: 3000 })
    }
    const set = async (value: string) => {
      await open()
      await popup.locator("select:enabled").selectOption(value)
      await popup
        .getByRole("dialog")
        .getByRole("button", { name: "Save", exact: true })
        .press("Enter")
      await popup
        .getByRole("dialog")
        .waitFor({ state: "hidden", timeout: 3000 })
    }
    await set("Apple")
    await page.bringToFront()
    await check("Continue with Apple")
    await page.getByText("Continue with passkey").click()
    await reload()
    await page.bringToFront()
    await check("Continue with Apple")
    await open()
    await popup
      .getByRole("dialog")
      .getByRole("button", { name: "Clear", exact: true })
      .press("Enter")
    await page.bringToFront()
    await hint.waitFor({ state: "detached", timeout: 3000 })
    await page.getByText("Continue with passkey").click()
    await reload()
    await check("Continue with passkey")
    await page.locator("button[type=submit]").click()
    await reload()
    await check("Sign in")
    await set("off")
    await page.bringToFront()
    await hint.waitFor({ state: "detached", timeout: 3000 })
    await page.locator("span").click()
    await reload()
    expect(await hint.count()).toBe(0)
  } finally {
    await extension.close()
    await server.close()
    await site.close()
  }
})
