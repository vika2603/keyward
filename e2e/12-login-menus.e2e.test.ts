import { expect, it } from "vitest"
import { launchExtension } from "./harness"
import { startMockBitwarden } from "./mock-bitwarden"
import { startTestSite } from "./test-site"

interface MenuBrowser {
  chrome: {
    storage: {
      session: {
        get(key: string): Promise<Record<string, unknown>>
        set(value: Record<string, unknown>): Promise<void>
      }
    }
    contextMenus: { update(id: string, changes: object): Promise<void> }
  }
}

it("registers native menu children and resolves the requested login in the popup", async () => {
  const site = await startTestSite()
  const server = await startMockBitwarden()
  const extension = await launchExtension()
  try {
    server.reset({
      ciphers: [
        {
          Id: "menu-login",
          Type: 1,
          Edit: true,
          Reprompt: 0,
          Name: server.encrypt("Work portal"),
          Login: {
            Username: server.encrypt("alice"),
            Password: server.encrypt("Mock-login-2026"),
            Uris: [{ Uri: server.encrypt(site.origin), Match: null }],
          },
        },
      ],
    })
    await extension.seedBitwarden({ server, settings: { contextMenu: true } })
    // Keep the website active while opening the extension in a background tab.
    const popup = await extension.context.newPage()
    const page = await extension.context.newPage()
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    await page.bringToFront()
    // Chrome's native context menu isn't page DOM. A no-op update rejects for an unregistered ID.
    await expect
      .poll(
        () =>
          extension.serviceWorker.evaluate(async () => {
            const { storage, contextMenus } = (
              globalThis as unknown as MenuBrowser
            ).chrome
            const key = "loginMenus.listing"
            const listing = (await storage.session.get(key))[key] as
              | {
                  renderId: string
                  tabId: number
                  origin: string
                  entries: { vaultId: string; loginId: string; name: string }[]
                }
              | undefined
            const entry = listing?.entries[0]
            if (!listing || !entry) return null
            const ids = ["detail", "edit", "fill", "copyPassword"].map(
              (action) => `loginMenus.${action}.${listing.renderId}.0`,
            )
            ids.push(
              "loginMenus.site",
              "loginMenus.generator",
              "loginMenus.add",
              "loginMenus.search",
            )
            await Promise.all(ids.map((id) => contextMenus.update(id, {})))
            // Hand off the same reference that a native click queues, without transmitting credentials.
            await storage.session.set({
              "popup.view": {
                name: "menuLogin",
                origin: listing.origin,
                tabId: listing.tabId,
                vaultId: entry.vaultId,
                loginId: entry.loginId,
                edit: false,
              },
            })
            return entry.name
          }),
        { timeout: 5000 },
      )
      .toBe("Work portal · alice")
    await popup.goto(extension.extensionUrl("popup.html"))
    await popup.getByText("Login details").waitFor({ timeout: 5000 })
    await popup
      .getByText("Work portal", { exact: true })
      .waitFor({ timeout: 5000 })
    await popup.getByText("alice", { exact: true }).waitFor({ timeout: 5000 })
  } finally {
    await extension.close()
    await server.close()
    await site.close()
  }
})
