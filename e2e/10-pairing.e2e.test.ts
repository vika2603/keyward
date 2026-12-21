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

it("uses an exact Passwords choice for Bitwarden sign-in, clearing it on a server change", async () => {
  const extension = await launchExtension()
  try {
    await extension.clearStorage({ appleEnabled: true })
    await extension.context.addInitScript(() => {
      if (location.pathname !== "/options.html") return
      const { runtime } = (
        globalThis as unknown as {
          chrome: {
            runtime: {
              sendMessage: (message: {
                type: string
                payload: Record<string, string>
              }) => Promise<unknown>
            }
          }
        }
      ).chrome
      const send = runtime.sendMessage.bind(runtime)
      runtime.sendMessage = async (message) => {
        const { type, payload } = message
        if (type === "bitwarden.passwordsLogins")
          return {
            ok: true,
            value:
              payload.server === ""
                ? [
                    {
                      email: "user@example.test",
                      host: "vault.bitwarden.com",
                      loginId: "first",
                    },
                    {
                      email: "other@example.test",
                      host: "vault.bitwarden.com",
                      loginId: "second",
                    },
                  ]
                : [],
          }
        if (type === "bitwarden.signInFromPasswords") {
          if (
            payload.server !== "" ||
            payload.loginId !== "first" ||
            "password" in payload
          )
            throw new Error("Unexpected account selection")
          return {
            ok: true,
            value: {
              kind: "secondStep",
              pending: {
                server: "",
                email: "user@example.test",
                methods: ["authenticator"],
              },
            },
          }
        }
        return send(message)
      }
    })
    const page = await extension.openExtensionPage("options.html#onboard")
    page.setDefaultTimeout(5000)
    const password = page.getByLabel("Master password", { exact: true })
    const choice = page.getByRole("button", { name: /user@example.test/ })
    await password.click()
    await choice.waitFor()
    await password.press("Escape")
    await choice.waitFor({ state: "detached" })
    await page.getByRole("button", { name: "Server: bitwarden.com" }).click()
    await page.getByRole("menuitemradio", { name: "bitwarden.eu" }).click()
    await password.click()
    await page.getByRole("button", { name: "Server: bitwarden.eu" }).waitFor()
    expect(await choice.count()).toBe(0)
    await page.getByRole("button", { name: "Server: bitwarden.eu" }).click()
    await page.getByRole("menuitemradio", { name: "bitwarden.com" }).click()
    await page.getByLabel("Email", { exact: true }).fill("user@")
    await choice.waitFor()
    expect(await page.getByText("other@example.test").count()).toBe(0)
    expect(await password.inputValue()).toBe("")
    await password.press("ArrowDown")
    await expect
      .poll(() => choice.evaluate((node) => document.activeElement === node))
      .toBe(true)
    await page.keyboard.press("Enter")
    await page.getByRole("button", { name: "Verify and sign in" }).waitFor()
  } finally {
    await extension.close()
  }
})

it("offers Passwords actions on this site and search results, preserving the chosen subdomain", async () => {
  const extension = await launchExtension()
  try {
    await extension.clearStorage({ appleEnabled: true })
    await extension.context.addInitScript(() => {
      if (location.pathname !== "/popup.html") return
      const runtime = (
        globalThis as unknown as {
          chrome: {
            runtime: {
              sendMessage: (message: {
                type: string
                payload: { site?: string; loginId?: string }
              }) => Promise<unknown>
            }
          }
        }
      ).chrome.runtime
      const send = runtime.sendMessage.bind(runtime)
      const logins = ["a.example.test", "b.example.test"].map((host, i) => ({
        id: host,
        host,
        username: "alex",
        title: host,
        canUpdatePassword: !!i,
        hasCode: !!i,
      }))
      const vaults = [
        {
          kind: "apple",
          id: "apple",
          status: "ready",
          label: "Passwords",
          logins,
        },
        {
          kind: "bitwarden",
          id: "bw",
          status: "ready",
          label: "Team",
          logins: [],
        },
      ]
      runtime.sendMessage = async (message) => {
        const { type, payload } = message
        if (type === "popup.state")
          return {
            ok: true,
            value: {
              page: { url: "https://example.test", host: "example.test" },
              vaults,
            },
          }
        if (type === "popup.search") return { ok: true, value: vaults }
        if (type === "popup.allItems") return { ok: true, value: [] }
        if (
          type === "apple.openPasswordsApp" ||
          type === "popup.copyPassword"
        ) {
          sessionStorage.setItem(type, payload.site ?? payload.loginId ?? "")
          return { ok: true, value: null }
        }
        return send(message)
      }
    })
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(4000)
    await popup.setViewportSize({ width: 380, height: 600 })
    const rightClick = () =>
      popup
        .getByText("b.example.test", { exact: true })
        .click({ button: "right" })
    const menu = popup.getByRole("menu")
    const appleRow = popup.getByText("b.example.test", { exact: true })
    const actions = popup
      .getByRole("button", { name: "Copy password for b.example.test" })
      .locator("..")
    const opacity = () =>
      actions.evaluate((element) => getComputedStyle(element).opacity)
    await appleRow.waitFor()
    expect(await opacity()).toBe("0")
    await appleRow.hover()
    await expect.poll(opacity).toBe("1")
    await popup.mouse.move(1, 1)
    await expect.poll(opacity).toBe("0")
    await popup.keyboard.press("Tab")
    await appleRow.locator("xpath=ancestor::button").focus()
    await expect.poll(opacity).toBe("1")
    await rightClick()
    await menu
      .getByRole("menuitem", { name: "Copy verification code" })
      .waitFor()
    expect(
      await menu.getByText(/folder|trash|favorites|collection/i).count(),
    ).toBe(0)
    expect(
      await popup.evaluate(() => sessionStorage.getItem("popup.copyPassword")),
    ).toBeNull()
    await menu.getByRole("menuitem", { name: "Copy password" }).click()
    await expect
      .poll(() =>
        popup.evaluate(() => sessionStorage.getItem("popup.copyPassword")),
      )
      .toBe("b.example.test")
    const checkDismissed = async () => {
      await menu.waitFor({ state: "detached" })
      await popup.getByText("a.example.test", { exact: true }).hover()
      await expect.poll(opacity).toBe("0")
      await expect
        .poll(() =>
          actions.evaluate(
            (el) =>
              el.parentElement &&
              getComputedStyle(el.parentElement).backgroundColor,
          ),
        )
        .toBe("rgba(0, 0, 0, 0)")
    }
    await checkDismissed()
    await rightClick()
    await menu.waitFor()
    await popup.keyboard.press("Escape")
    await checkDismissed()
    await rightClick()
    await menu.waitFor()
    await popup.mouse.click(6, 350)
    await checkDismissed()
    const passwords = popup.getByRole("tab", { name: "Passwords" })
    await passwords.click()
    await appleRow.waitFor()
    expect(await popup.getByText(/This site ·/).count()).toBe(0)
    await passwords.press("ArrowDown")
    expect(
      await popup.locator("[data-row]:focus").getAttribute("data-row"),
    ).toBe("apple:a.example.test")
    const mainMenu = popup.getByRole("button", { name: "Keyward menu" })
    if (process.env.KEYWARD_UI_SHOTS_DIR)
      await popup
        .getByText("Copied", { exact: true })
        .waitFor({ state: "hidden", timeout: 8000 })
    await mainMenu.click()
    await menu
      .getByRole("menuitem", { name: "Site rules for example.test" })
      .waitFor()
    await menu.getByRole("menuitem", { name: "Lock Passwords" }).waitFor()
    if (process.env.KEYWARD_UI_SHOTS_DIR)
      await popup.screenshot({
        path: `${process.env.KEYWARD_UI_SHOTS_DIR}/main-menu.png`,
        animations: "disabled",
      })
    await popup.keyboard.press("Escape")
    await menu.waitFor({ state: "hidden" })
    await expect
      .poll(() =>
        mainMenu.evaluate((button) => button === document.activeElement),
      )
      .toBe(true)
    await popup.keyboard.press("Enter")
    await menu.getByRole("menuitem", { name: "Open Passwords App" }).click()
    await expect
      .poll(() =>
        popup.evaluate(() => sessionStorage.getItem("apple.openPasswordsApp")),
      )
      .toBe("")
    await popup
      .getByText("a.example.test", { exact: true })
      .click({ button: "right" })
    await menu.getByRole("menuitem", { name: "View details" }).waitFor()
    expect(await menu.getByRole("menuitem", { name: "Edit" }).count()).toBe(0)
    await popup.keyboard.press("Escape")
    await popup.getByPlaceholder("Search by website").fill("example.test")
    await rightClick()
    await menu.getByRole("menuitem", { name: "Open in Passwords App" }).click()
    await expect
      .poll(() =>
        popup.evaluate(() => sessionStorage.getItem("apple.openPasswordsApp")),
      )
      .toBe("b.example.test")
    await rightClick()
    await menu.getByRole("menuitem", { name: "Edit", exact: true }).click()
    await popup.getByText("Edit login", { exact: true }).waitFor()
    await popup.close()
  } finally {
    await extension.close()
  }
})
