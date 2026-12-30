import type { Handlers } from "@/lib/messaging"
import type { VaultInfo } from "@/lib/providers/types"
import { keyLabel } from "@/lib/totp"
import { parentArg } from "@/lib/trace-method"
import type { BackgroundApi } from "../api"
import { finishSetup, pendingSetup } from "../code-setup"
import type { Providers } from "../providers"
import { namedVaultWith } from "./capabilities"
import { popupOnly } from "./request-context"
import { optionalText } from "./validation"

export function codeSetupHandlers(providers: Providers) {
  return {
    "popup.codeSetup": {
      allow: popupOnly,
      handle: async (_request, sender) => {
        const { uri, page } = await pendingSetup()
        const vaults = await providers.loginsForPage(
          page,
          undefined,
          sender.activityId,
        )
        const setupOf = (vault: VaultInfo) =>
          providers.providerOf(vault.id).codeSetup?.(vault.id, page) ?? null
        const ready = vaults.filter((vault) => vault.status === "ready")
        const appVaultIds = ready
          .filter((vault) => setupOf(vault) === "app")
          .map((vault) => vault.id)
        return {
          host: page.hostname,
          ...keyLabel(uri),
          apple: appVaultIds.length > 0,
          appVaultIds,
          vaults: ready.filter(
            (vault) => setupOf(vault) === "login" && !vault.error,
          ),
          locked: vaults
            .filter((vault) => vault.status === "locked" && setupOf(vault))
            .map(({ logins: _, ...info }) => info),
        }
      },
    },
    "popup.setUpCode": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId }, sender) => {
        const { uri, page } = await pendingSetup()
        const vault = namedVaultWith(providers, vaultId, "setUpCode")
        await vault.provider.setUpCode(
          vault.vaultId,
          optionalText(loginId, "loginId"),
          page,
          uri,
          ...parentArg(sender.activityId),
        )
        await finishSetup()
        return null
      },
    },
  } satisfies Partial<Handlers<BackgroundApi>>
}
