import type { Handlers } from "@/lib/messaging"
import { VaultError } from "@/lib/providers/types"
import type { BackgroundApi } from "../api"
import { MAX_PASSWORD_LENGTH } from "../limits"
import type { Providers } from "../providers"
import { defaultTarget, saveTargetOf, saveTargets } from "../save-targets"
import { namedVault } from "./capabilities"
import { popupOnly } from "./request-context"
import {
  newLoginDetailsInput,
  optionalText,
  requireText,
  siteInput,
} from "./validation"

export function popupSaveHandlers(providers: Providers) {
  return {
    "popup.saveTargets": {
      allow: popupOnly,
      handle: async ({ site }) => {
        const ready = await providers.savable()
        const url = siteInput(site)
        const targets = url ? await saveTargets(providers, url) : ready
        return {
          targets: targets.map((vault) => saveTargetOf(providers, vault)),
          defaultTarget: await defaultTarget(targets, url),
          unsupported: url
            ? ready.filter(
                (vault) => !providers.providerOf(vault.id).canSave(url),
              )
            : [],
        }
      },
    },
    "popup.saveLogin": {
      allow: popupOnly,
      handle: async ({
        vaultId,
        site,
        username,
        password,
        details,
        attempt,
      }) => {
        const url = siteInput(site)
        if (!url) throw new VaultError("Not a web address", "invalidSite")
        const checkedUsername = requireText(username, "username").trim()
        const checkedPassword = requireText(
          password,
          "password",
          MAX_PASSWORD_LENGTH,
        )
        if (!checkedUsername && !checkedPassword)
          throw new VaultError("No username or password", "invalidInput")
        const vault = namedVault(providers, vaultId)
        const targets = await saveTargets(providers, url)
        if (!targets.some((target) => target.id === vault.vaultId)) {
          throw new VaultError(
            "The chosen place is not available",
            "unknownVault",
          )
        }
        await vault.provider.save(
          vault.vaultId,
          {
            url,
            username: checkedUsername,
            password: checkedPassword,
            details: newLoginDetailsInput(details),
          },
          optionalText(attempt, "attempt") ?? undefined,
        )
        return null
      },
    },
  } satisfies Partial<Handlers<BackgroundApi>>
}
