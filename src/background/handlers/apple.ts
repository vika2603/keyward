import type { Handlers } from "@/lib/messaging"
import type { AppleProvider } from "@/lib/providers/apple/apple-provider"
import {
  type AppleState,
  needsSetup,
} from "@/lib/providers/apple/helper-session"
import { APPLE_VAULT_ID } from "@/lib/providers/apple/vault-id"
import { VaultError } from "@/lib/providers/types"
import { getSettings, siteSettingsFor, updateSettings } from "@/lib/settings"
import type { BackgroundApi } from "../api"
import { MAX_HOST_LENGTH } from "../limits"
import { openPopup } from "../popup-window"
import { activePage } from "./request-context"
import { pairingPages, popupOnly, setupPages } from "./senders"
import { requireText, siteInput } from "./validation"

export function appleHandlers(apple: AppleProvider) {
  /** Connects to the helper without pairing, so nothing shows on the Mac. */
  const reach = async (parentId?: number): Promise<AppleState> => {
    await apple.helper.setEnabled(true, parentId)
    return apple.helper.getState()
  }
  /** Leaves the helper off again unless Passwords is on by now; the user may turn it on meanwhile. */
  const followSwitch = async () => {
    if (!(await getSettings()).appleEnabled)
      await apple.helper.setEnabled(false)
  }

  return {
    "apple.codeAccounts": popupOnly(async ({ url }, sender) => {
      const { page } = await activePage(sender)
      if (!page || page.href !== url || !apple.helper.paired) return []
      const { vaults } = siteSettingsFor(await getSettings(), page.hostname)
      if (vaults && !vaults.includes(APPLE_VAULT_ID)) return []
      const options =
        sender.activityId !== undefined
          ? { trace: { id: sender.activityId, result: {} } }
          : undefined
      return apple.api.listCodes(page, [], options)
    }),
    "apple.state": popupOnly(() => apple.helper.getState()),
    "apple.startPairing": popupOnly(async ({ restart }, sender) => {
      const state = await reach(sender.activityId)
      if (needsSetup(state)) {
        await followSwitch()
        return state
      }
      // Pairing from a page is using Passwords, so it turns Passwords on.
      if (!(await getSettings()).appleEnabled)
        await updateSettings({ appleEnabled: true })
      await apple.helper.startPairing(Boolean(restart), sender.activityId)
      return apple.helper.getState()
    }),
    "apple.checkSetup": pairingPages((_, sender) =>
      apple.helper.checkSetup(sender.activityId),
    ),
    "apple.submitCode": popupOnly(async ({ code }, sender) => {
      if (typeof code !== "string" || !/^\d{6}$/.test(code)) {
        throw new VaultError("The code has six digits", "invalidInput")
      }
      await apple.helper.submitCode(code, sender.activityId)
      return apple.helper.getState()
    }),
    // The popup pairs for itself.
    "apple.pairInPopup": setupPages.ack(() =>
      openPopup({
        name: "connect",
        kind: "apple",
        vaultId: APPLE_VAULT_ID,
        fromMenu: true,
      }),
    ),
    "apple.openPasswordsApp": popupOnly.ack(({ site }) =>
      apple.openPasswordsApp(
        site === undefined
          ? undefined
          : requireText(site, "site", MAX_HOST_LENGTH),
      ),
    ),
    "apple.openNewPasswordSheet": popupOnly.ack(async ({ site }) => {
      const url = siteInput(site)
      if (!url) throw new VaultError("Not a web address", "invalidSite")
      await apple.openNewPasswordSheet(url.hostname)
    }),
  } satisfies Partial<Handlers<BackgroundApi>>
}
