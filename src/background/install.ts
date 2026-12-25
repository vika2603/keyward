import { storage } from "wxt/utils/storage"
import { isRecord } from "@/lib/guards"
import type { HelperCheck } from "@/lib/providers/apple/helper-port"
import { updateSettings } from "@/lib/settings"

/**
 * Chrome runs content scripts only in pages loaded after the extension was installed or updated;
 * pages already open get them here, so their fields show the icon without a reload.
 */
async function injectIntoOpenTabs(): Promise<void> {
  const tabs = await browser.tabs.query({ url: ["http://*/*", "https://*/*"] })
  await Promise.all(
    tabs.map((tab) =>
      tab.id === undefined
        ? undefined
        : browser.scripting
            .executeScript({
              target: { tabId: tab.id, allFrames: true },
              files: ["/content-scripts/content.js"],
            })
            .catch(() => {}),
    ),
  )
}

/**
 * Opens the welcome page, which connects a new install's first vaults. Passwords is turned on
 * first when the browser already reaches its helper, as after a reinstall, so the page opens with
 * it connected rather than offering to connect it.
 */
async function welcome(
  checkPasswords: () => Promise<HelperCheck>,
): Promise<void> {
  const check = await checkPasswords().catch(() => null)
  if (check?.reached)
    await updateSettings({ appleEnabled: true }).catch(() => {})
  await browser.tabs.create({ url: browser.runtime.getURL("/welcome.html") })
}

/** Retire the old account/session settings without copying secrets into plaintext storage. */
async function dropAccountForwarding() {
  const local = browser.storage.local
  let keys: string[]
  try {
    keys = await local.getKeys()
  } catch {
    // Older browsers do not support listing storage keys separately.
    keys = Object.keys(await local.get(null))
  }
  const accounts = keys.filter((key) => key.startsWith("bitwarden.secrets."))
  if (!accounts.length) return
  const records = await local.get(accounts)
  await Promise.all(
    accounts.map(async (key) => {
      const record = records[key]
      if (!isRecord(record) || !Object.hasOwn(record, "emailForwarding")) return
      const { emailForwarding: _old, ...rest } = record
      if (Object.keys(rest).length) await local.set({ [key]: rest })
      else await local.remove(key)
    }),
  )
}

async function dropLegacyForwardingChoices(): Promise<void> {
  const choices = await storage.getItem<Record<string, unknown>>(
    "local:generatorChoices",
  )
  const username = choices?.username
  if (!isRecord(username)) return
  const {
    forwardingAccountId: _account,
    forwardingApiKey: _apiKey,
    forwardingDomain: _domain,
    forwardingBaseUrl: _baseUrl,
    ...kept
  } = username
  if (Object.keys(kept).length === Object.keys(username).length) return
  await storage.setItem("local:generatorChoices", {
    ...choices,
    username: kept,
  })
}

/** Unpacked upgrades may start a new worker without firing an update event. */
export async function retireLegacyForwarding() {
  const done = "local:legacyForwardingRemoved"
  if (await storage.getItem<boolean>(done)) return
  await Promise.all([
    dropLegacyForwardingChoices(),
    dropAccountForwarding(),
    storage.removeItem("session:generator.forwarding"),
  ])
  await storage.setItem(done, true)
}

/**
 * What an install or an update of the extension starts, as `runtime.onInstalled` reports it.
 * `checkPasswords` asks whether the browser reaches the Passwords helper.
 */
export async function whenInstalled(
  reason: string,
  checkPasswords: () => Promise<HelperCheck>,
): Promise<void> {
  const work: Promise<unknown>[] = []
  // Tabs opened before an install or update have no working content script; after a browser
  // update they still have theirs.
  if (reason === "install" || reason === "update")
    work.push(injectIntoOpenTabs())
  if (reason === "install") work.push(welcome(checkPasswords))
  // Neither the old passkey site list nor the native menu ID list is used anymore.
  if (reason === "update") {
    work.push(
      storage.removeItem("local:passkeySites"),
      storage.removeItem("local:loginMenus.topLevel"),
    )
  }
  await Promise.allSettled(work)
}
