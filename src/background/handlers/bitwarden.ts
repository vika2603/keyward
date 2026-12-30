import type { Handlers } from "@/lib/messaging"
import type {
  AccountSummary,
  BitwardenProvider,
} from "@/lib/providers/bitwarden/bitwarden-provider"
import { normalizeServerAddress } from "@/lib/providers/bitwarden/server"
import { VaultError } from "@/lib/providers/types"
import type { BackgroundApi } from "../api"
import {
  MAX_ACCOUNT_NAME_LENGTH,
  MAX_PASSKEY_PART_LENGTH,
  MAX_SECOND_STEP_CODE_LENGTH,
} from "../limits"
import {
  masterPasswordLogins,
  pairableMasterPasswordVaults,
  passwordsAvailability,
  passwordsLogins,
  signInFromPasswords,
  unlockFromVault,
} from "../master-password"
import { signInWithPasskey, signInWithSecurityKey } from "../passkey-sign-in"
import type { Providers } from "../providers"
import { connectPages, signInPages } from "./request-context"
import {
  codeSecondStepMethod,
  customEndpointsOf,
  prfOutputOf,
  requireText,
} from "./validation"

export function bitwardenHandlers(
  bitwarden: BitwardenProvider,
  providers: Providers,
) {
  const knownAccount = async (accountId: unknown): Promise<AccountSummary> => {
    const checkedId = requireText(accountId, "accountId")
    const account = (await bitwarden.accounts()).find(
      (candidate) => candidate.id === checkedId,
    )
    if (!account) throw new VaultError("Unknown account", "unknownVault")
    return account
  }

  return {
    "bitwarden.accounts": {
      allow: signInPages,
      handle: () => bitwarden.accounts(),
    },
    "bitwarden.unlock": {
      allow: connectPages,
      handle: async ({ accountId, password }, sender) => {
        await bitwarden.unlock(
          requireText(accountId, "accountId"),
          requireText(password, "password"),
          sender.activityId,
        )
        return null
      },
    },
    "bitwarden.masterPasswordLogins": {
      allow: connectPages,
      handle: async ({ accountId }, sender) =>
        masterPasswordLogins(
          providers,
          await knownAccount(accountId),
          sender.activityId,
        ),
    },
    "bitwarden.pairableMasterPasswordVaults": {
      allow: connectPages,
      handle: async ({ accountId }) =>
        pairableMasterPasswordVaults(providers, await knownAccount(accountId)),
    },
    "bitwarden.unlockFromVault": {
      allow: connectPages,
      handle: async ({ accountId, vaultId, loginId }, sender) => {
        await unlockFromVault(
          providers,
          await knownAccount(accountId),
          requireText(vaultId, "vaultId"),
          requireText(loginId, "loginId"),
          sender.activityId,
        )
        return null
      },
    },
    "bitwarden.passkeyUnlock": {
      allow: connectPages,
      handle: async ({ accountId }) =>
        bitwarden.passkeyUnlock((await knownAccount(accountId)).id),
    },
    "bitwarden.unlockWithPasskey": {
      allow: connectPages,
      handle: async ({ accountId, credentialId, prfOutput }, sender) => {
        await bitwarden.unlockWithPasskey(
          (await knownAccount(accountId)).id,
          requireText(credentialId, "credentialId", MAX_PASSKEY_PART_LENGTH),
          prfOutputOf(prfOutput),
          sender.activityId,
        )
        return null
      },
    },
    "bitwarden.signOut": {
      allow: ["options"],
      handle: async ({ accountId }, sender) => {
        await bitwarden.signOut(
          requireText(accountId, "accountId"),
          sender.activityId,
        )
        return null
      },
    },
    "bitwarden.sync": {
      allow: ["options"],
      handle: async ({ accountId }, sender) => {
        const account = await knownAccount(accountId)
        if (!account.unlocked) throw new VaultError("Locked", "locked")
        await bitwarden.sync(account.id, sender.activityId)
        return null
      },
    },
    "bitwarden.renameAccount": {
      allow: ["options"],
      handle: async ({ accountId, name }) => {
        const account = await knownAccount(accountId)
        await bitwarden.renameAccount(
          account.id,
          requireText(name, "name", MAX_ACCOUNT_NAME_LENGTH),
        )
        return null
      },
    },
    "bitwarden.passwordsLogins": {
      allow: signInPages,
      handle: ({ server, endpoints }, sender) =>
        passwordsLogins(
          providers,
          normalizeServerAddress(requireText(server, "server")),
          customEndpointsOf(endpoints),
          sender.activityId,
        ),
    },
    "bitwarden.passwordsAvailability": {
      allow: signInPages,
      handle: ({ server, endpoints }) =>
        passwordsAvailability(
          providers,
          normalizeServerAddress(requireText(server, "server")),
          customEndpointsOf(endpoints),
        ),
    },
    "bitwarden.signInFromPasswords": {
      allow: signInPages,
      handle: ({ server, endpoints, loginId }, sender) =>
        signInFromPasswords(
          providers,
          bitwarden,
          normalizeServerAddress(requireText(server, "server")),
          customEndpointsOf(endpoints),
          requireText(loginId, "loginId"),
          sender.activityId,
        ),
    },
    "bitwarden.signIn": {
      allow: signInPages,
      handle: ({ server, endpoints, email, password }, sender) =>
        bitwarden.signIn(
          normalizeServerAddress(requireText(server, "server")),
          {
            email: requireText(email, "email").trim(),
            password: requireText(password, "password"),
          },
          customEndpointsOf(endpoints),
          sender.activityId,
        ),
    },
    "bitwarden.signInWithPasskey": {
      allow: signInPages,
      handle: async ({ server, endpoints }, sender) => ({
        accountId: await signInWithPasskey(
          bitwarden,
          normalizeServerAddress(requireText(server, "server")),
          customEndpointsOf(endpoints),
          sender.activityId,
        ),
      }),
    },
    "bitwarden.pendingSignIn": {
      allow: signInPages,
      handle: () => bitwarden.pendingSignIn(),
    },
    "bitwarden.sendEmailCode": {
      allow: signInPages,
      handle: async (_, sender) => {
        await bitwarden.sendEmailCode(sender.activityId)
        return null
      },
    },
    "bitwarden.submitSecondStep": {
      allow: signInPages,
      handle: async ({ method, code }, sender) => ({
        accountId: await bitwarden.submitSecondStep(
          codeSecondStepMethod(method),
          requireText(code, "code", MAX_SECOND_STEP_CODE_LENGTH),
          sender.activityId,
        ),
      }),
    },
    "bitwarden.signInWithSecurityKey": {
      allow: signInPages,
      handle: async (_, sender) => ({
        accountId: await signInWithSecurityKey(bitwarden, sender.activityId),
      }),
    },
    "bitwarden.cancelSignIn": {
      allow: signInPages,
      handle: async () => {
        await bitwarden.cancelSignIn()
        return null
      },
    },
  } satisfies Partial<Handlers<BackgroundApi>>
}
