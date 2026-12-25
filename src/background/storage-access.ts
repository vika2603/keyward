import { ACCOUNTS_KEY } from "@/lib/providers/bitwarden/account-store"
import { CONTENT_MESSAGE } from "./api"

/**
 * Only extension views and the worker need access to vault data and generator history. Frames hear
 * of changed settings from here, and of changed vaults once those settle (see `announceChanges`).
 */
export function protectLocalStorage(): void {
  void browser.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" })
  browser.storage.local.onChanged.addListener((changes) => {
    if (
      changes.settings ||
      changes.rememberLoginMethods ||
      changes.loginHintPosition ||
      changes.fieldRoles ||
      changes.disabledFieldFixes ||
      changes[ACCOUNTS_KEY]
    )
      void refreshFrames().catch(() => {})
  })
}

/** Notify all frames, including login forms embedded across origins. No stored values travel with the notice. */
export async function refreshFrames(): Promise<void> {
  const tabs = await browser.tabs.query({
    url: ["http://*/*", "https://*/*"],
    discarded: false,
  })
  await Promise.allSettled(
    tabs.map(({ id }) => {
      if (id === undefined) return undefined
      return browser.tabs.sendMessage(id, {
        [CONTENT_MESSAGE]: 1,
        type: "config.changed",
      })
    }),
  )
}
