import type { Handlers, Sender } from "@/lib/messaging"
import { type NewLogin, VaultError } from "@/lib/providers/types"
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
import {
  codeSetupVault,
  namedVault,
  popupVault,
  textArg,
  textPair,
} from "./capabilities"
import { popupOnly } from "./senders"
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
  const { withResult, command } = popupVault(providers)
  const loginKey = textArg("loginId")
  // Bind the checked IDs and trace to one request. Nothing is read until the handler asks for it.
  function loginFor(
    input: { vaultId?: unknown; loginId?: unknown },
    { activityId }: Sender,
  ) {
    const { provider, vaultId } = namedVault(providers, input.vaultId)
    const id = requireText(input.loginId, "loginId")
    const steps = new VaultSteps(provider, vaultId, activityId)
    return {
      vaultId,
      id,
      details: () =>
        provider.details(vaultId, id, null, ...parentArg(activityId)),
      password: async () => (await steps.readCredential(id, null)).password,
      code: () => steps.readCode(id, null),
      update: (change: NewLogin) => steps.updateLogin(id, change),
    }
  }

  return {
    "popup.changePassword": popupOnly.ack(async (input, sender) => {
      const login = loginFor(input, sender)
      const { uris } = await login.details()
      if (!uris.some((uri) => hostOfSavedUri(uri) === input.host))
        throw new VaultError("The login changed", "pageChanged")
      await beginChange(
        login.vaultId,
        login.id,
        requireText(input.host, "host"),
      )
    }),
    "popup.copyPassword": popupOnly.ack(async (input, sender) => {
      const password = await loginFor(input, sender).password()
      if (!password)
        throw new VaultError("The login has no password", "noPassword")
      await copyText(password, true, sender.activityId)
    }),
    "popup.details": popupOnly(async (input, sender) =>
      loginFor(input, sender).details(),
    ),
    "popup.revealPassword": popupOnly(async (input, sender) => ({
      password: await loginFor(input, sender).password(),
    })),
    "popup.oneTimeCode": popupOnly(async (input, sender) =>
      loginFor(input, sender).code(),
    ),
    "popup.passwordHistory": withResult(
      (p) => p.passwordHistory,
      loginKey,
      () => new VaultError("The vault keeps no password history", "notFound"),
    ),
    "popup.editable": withResult((p) => p.editable, loginKey),
    "popup.editLogin": command(
      (p) => p.edit,
      ({ loginId, change }) => [
        requireText(loginId, "loginId"),
        loginEdit(change),
      ],
    ),
    "popup.updatePassword": popupOnly(async (input, sender) => {
      const login = loginFor(input, sender)
      const password = requireText(
        input.password,
        "password",
        MAX_PASSWORD_LENGTH,
      )
      if (!password)
        throw new VaultError("Password cannot be empty", "invalidInput")
      const details = await login.details()
      return login.update({
        url: requireSiteUrl(details.uris),
        username:
          optionalText(input.username, "username")?.trim() || details.username,
        password,
      })
    }),
    "popup.setUpLoginCode": popupOnly.ack(
      async ({ vaultId, loginId, key }, sender) => {
        const vault = codeSetupVault(providers, vaultId)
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
        await vault.setUpCode(
          checkedId,
          siteUrl,
          keyUri,
          ...parentArg(sender.activityId),
        )
      },
    ),
    "popup.removePasskey": command(
      (p) => p.removePasskey,
      textPair("loginId", "credentialId"),
    ),
    "popup.syncConflict": popupOnly.ack(
      async (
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
      },
    ),
    "popup.passReprompt": command(
      (p) => p.passReprompt,
      textPair("itemId", "password"),
    ),
    "popup.removeLogin": command((p) => p.remove, loginKey),
    "popup.checkBreach": popupOnly(async (input, sender) => {
      const password =
        input.password === undefined
          ? await loginFor(input, sender).password()
          : requireText(input.password, "password", MAX_PASSWORD_LENGTH)
      if (!password)
        throw new VaultError("The login has no password", "noPassword")
      return { count: await checkPasswordBreach(password, sender.activityId) }
    }),
  } satisfies Partial<Handlers<BackgroundApi>>
}
