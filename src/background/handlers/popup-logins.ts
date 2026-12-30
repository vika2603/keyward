import type { Handlers } from "@/lib/messaging"
import { type Credential, VaultError } from "@/lib/providers/types"
import { checkPasswordBreach } from "@/lib/security-check"
import { hostOfSavedUri } from "@/lib/site"
import { otpauthUriOf } from "@/lib/totp"
import { parentArg } from "@/lib/trace-method"
import type { BackgroundApi } from "../api"
import { copyText } from "../clipboard"
import { MAX_PASSWORD_LENGTH } from "../limits"
import { beginChange } from "../password-change"
import type { Providers } from "../providers"
import { VaultSteps } from "../vault-step"
import { namedVault, namedVaultWith } from "./capabilities"
import { popupOnly } from "./request-context"
import { loginEdit, optionalText, requireText, siteInput } from "./validation"

/** Validate every saved URI, including those after the first usable web address. */
function firstSiteUrl(uris: readonly string[]): URL | undefined {
  return uris.map(siteInput).find((url) => url !== null)
}

function requireSiteUrl(uris: readonly string[]): URL {
  const siteUrl = firstSiteUrl(uris)
  if (!siteUrl) throw new VaultError("Not a web address", "invalidSite")
  return siteUrl
}

/** Read and change individual logins from the popup. */
export function popupLoginHandlers(providers: Providers) {
  /** A login's password, read for the popup's own views; it never goes into a page from here. */
  const popupCredential = async (
    vaultId: unknown,
    loginId: unknown,
    parentId?: number,
  ): Promise<Credential> => {
    const vault = namedVault(providers, vaultId)
    return new VaultSteps(
      vault.provider,
      vault.vaultId,
      parentId,
    ).readCredential(requireText(loginId, "loginId"), null)
  }

  return {
    "popup.changePassword": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId, host }, sender) => {
        const vault = namedVault(providers, vaultId)
        const id = requireText(loginId, "loginId")
        const details = await vault.provider.details(
          vault.vaultId,
          id,
          null,
          ...parentArg(sender.activityId),
        )
        const matched = details.uris.some((uri) => hostOfSavedUri(uri) === host)
        if (!matched) throw new VaultError("The login changed", "pageChanged")
        await beginChange(vault.vaultId, id, requireText(host, "host"))
        return null
      },
    },
    "popup.copyPassword": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId }, sender) => {
        const { password } = await popupCredential(
          vaultId,
          loginId,
          sender.activityId,
        )
        if (!password)
          throw new VaultError("The login has no password", "noPassword")
        await copyText(password, true, sender.activityId)
        return null
      },
    },
    "popup.details": {
      allow: popupOnly,
      handle: ({ vaultId, loginId }, sender) => {
        const vault = namedVault(providers, vaultId)
        return vault.provider.details(
          vault.vaultId,
          requireText(loginId, "loginId"),
          null,
          ...parentArg(sender.activityId),
        )
      },
    },
    "popup.revealPassword": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId }, sender) => {
        const { password } = await popupCredential(
          vaultId,
          loginId,
          sender.activityId,
        )
        return { password }
      },
    },
    "popup.oneTimeCode": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId }, sender) => {
        const vault = namedVault(providers, vaultId)
        return new VaultSteps(
          vault.provider,
          vault.vaultId,
          sender.activityId,
        ).readCode(requireText(loginId, "loginId"), null)
      },
    },
    "popup.passwordHistory": {
      allow: popupOnly,
      handle: ({ vaultId, loginId }, sender) => {
        const vault = namedVaultWith(
          providers,
          vaultId,
          "passwordHistory",
          () =>
            new VaultError("The vault keeps no password history", "notFound"),
        )
        return vault.provider.passwordHistory(
          vault.vaultId,
          requireText(loginId, "loginId"),
          ...parentArg(sender.activityId),
        )
      },
    },
    "popup.editable": {
      allow: popupOnly,
      handle: ({ vaultId, loginId }, sender) => {
        const vault = namedVaultWith(providers, vaultId, "editable")
        return vault.provider.editable(
          vault.vaultId,
          requireText(loginId, "loginId"),
          ...parentArg(sender.activityId),
        )
      },
    },
    "popup.editLogin": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId, change }, sender) => {
        const vault = namedVaultWith(providers, vaultId, "edit")
        await vault.provider.edit(
          vault.vaultId,
          requireText(loginId, "loginId"),
          loginEdit(change),
          sender.activityId,
        )
        return null
      },
    },
    "popup.updatePassword": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId, password, username }, sender) => {
        const vault = namedVault(providers, vaultId)
        const checkedId = requireText(loginId, "loginId")
        const checkedPassword = requireText(
          password,
          "password",
          MAX_PASSWORD_LENGTH,
        )
        if (!checkedPassword)
          throw new VaultError("Password cannot be empty", "invalidInput")
        const details = await vault.provider.details(
          vault.vaultId,
          checkedId,
          null,
          ...parentArg(sender.activityId),
        )
        const siteUrl = requireSiteUrl(details.uris)
        const newUsername = optionalText(username, "username")?.trim()
        return new VaultSteps(
          vault.provider,
          vault.vaultId,
          sender.activityId,
        ).updateLogin(checkedId, {
          url: siteUrl,
          username: newUsername || details.username,
          password: checkedPassword,
        })
      },
    },
    "popup.setUpLoginCode": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId, key }, sender) => {
        const vault = namedVaultWith(providers, vaultId, "setUpCode")
        const checkedId = requireText(loginId, "loginId")
        const details = await vault.provider.details(
          vault.vaultId,
          checkedId,
          null,
          ...parentArg(sender.activityId),
        )
        const siteUrl = requireSiteUrl(details.uris)
        const keyUri = otpauthUriOf(requireText(key, "key"), {
          issuer: siteUrl.hostname,
          account: details.username,
        })
        if (!keyUri)
          throw new VaultError(
            "The authenticator key cannot be read",
            "invalidCodeKey",
          )
        await vault.provider.setUpCode(
          vault.vaultId,
          checkedId,
          siteUrl,
          keyUri,
          ...parentArg(sender.activityId),
        )
        return null
      },
    },
    "popup.removePasskey": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId, credentialId }, sender) => {
        const vault = namedVaultWith(providers, vaultId, "removePasskey")
        await vault.provider.removePasskey(
          vault.vaultId,
          requireText(loginId, "loginId"),
          requireText(credentialId, "credentialId"),
          ...parentArg(sender.activityId),
        )
        return null
      },
    },
    "popup.syncConflict": {
      allow: popupOnly,
      handle: async (
        { sourceVaultId, sourceLoginId, targetVaultId, targetLoginId },
        sender,
      ) => {
        const source = namedVault(providers, sourceVaultId)
        const target = namedVault(providers, targetVaultId)
        const checkedSourceId = requireText(sourceLoginId, "sourceLoginId")
        const checkedTargetId = requireText(targetLoginId, "targetLoginId")
        const sameLogin =
          source.vaultId === target.vaultId &&
          checkedSourceId === checkedTargetId
        if (sameLogin)
          throw new VaultError("Choose two different logins", "invalidInput")
        const credential = await new VaultSteps(
          source.provider,
          source.vaultId,
          sender.activityId,
        ).readCredential(checkedSourceId, null)
        if (!credential.password)
          throw new VaultError("The login has no password", "noPassword")
        const targetDetails = await target.provider.details(
          target.vaultId,
          checkedTargetId,
          null,
          ...parentArg(sender.activityId),
        )
        const update = await new VaultSteps(
          target.provider,
          target.vaultId,
          sender.activityId,
        ).updateLogin(checkedTargetId, {
          url: firstSiteUrl(targetDetails.uris) ?? null,
          username: targetDetails.username || credential.username,
          password: credential.password,
        })
        if (!update.confirmed)
          throw new VaultError("Update unconfirmed", "apple.saveUnconfirmed")
        return null
      },
    },
    "popup.passReprompt": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId, password }, sender) => {
        const vault = namedVaultWith(providers, vaultId, "passReprompt")
        await vault.provider.passReprompt(
          vault.vaultId,
          requireText(itemId, "itemId"),
          requireText(password, "password"),
          ...parentArg(sender.activityId),
        )
        return null
      },
    },
    "popup.removeLogin": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId }, sender) => {
        const vault = namedVaultWith(providers, vaultId, "remove")
        await vault.provider.remove(
          vault.vaultId,
          requireText(loginId, "loginId"),
          ...parentArg(sender.activityId),
        )
        return null
      },
    },
    "popup.checkBreach": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId, password: known }, sender) => {
        const password =
          known === undefined
            ? (await popupCredential(vaultId, loginId, sender.activityId))
                .password
            : requireText(known, "password", MAX_PASSWORD_LENGTH)
        if (!password)
          throw new VaultError("The login has no password", "noPassword")
        return { count: await checkPasswordBreach(password, sender.activityId) }
      },
    },
  } satisfies Partial<Handlers<BackgroundApi>>
}
