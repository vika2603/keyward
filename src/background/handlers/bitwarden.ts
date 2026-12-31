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
import { connectPages, optionsOnly, signInPages } from "./senders"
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
  const { signInFlow } = bitwarden
  const serverArgs = (server: unknown, endpoints: unknown) =>
    [
      normalizeServerAddress(requireText(server, "server")),
      customEndpointsOf(endpoints),
    ] as const
  const knownAccount = async (accountId: unknown): Promise<AccountSummary> => {
    const checkedId = requireText(accountId, "accountId")
    const account = (await bitwarden.accounts()).find(
      (candidate) => candidate.id === checkedId,
    )
    if (!account) throw new VaultError("Unknown account", "unknownVault")
    return account
  }

  return {
    "bitwarden.accounts": signInPages(() => bitwarden.accounts()),
    "bitwarden.unlock": connectPages.ack(({ accountId, password }, sender) =>
      bitwarden.unlock(
        requireText(accountId, "accountId"),
        requireText(password, "password"),
        sender.activityId,
      ),
    ),
    "bitwarden.masterPasswordLogins": connectPages(
      async ({ accountId }, sender) =>
        masterPasswordLogins(
          providers,
          await knownAccount(accountId),
          sender.activityId,
        ),
    ),
    "bitwarden.pairableMasterPasswordVaults": connectPages(
      async ({ accountId }) =>
        pairableMasterPasswordVaults(providers, await knownAccount(accountId)),
    ),
    "bitwarden.unlockFromVault": connectPages.ack(
      async ({ accountId, vaultId, loginId }, sender) =>
        unlockFromVault(
          providers,
          await knownAccount(accountId),
          requireText(vaultId, "vaultId"),
          requireText(loginId, "loginId"),
          sender.activityId,
        ),
    ),
    "bitwarden.passkeyUnlock": connectPages(async ({ accountId }) =>
      bitwarden.passkeyUnlock((await knownAccount(accountId)).id),
    ),
    "bitwarden.unlockWithPasskey": connectPages.ack(
      async ({ accountId, credentialId, prfOutput }, sender) =>
        bitwarden.unlockWithPasskey(
          (await knownAccount(accountId)).id,
          requireText(credentialId, "credentialId", MAX_PASSKEY_PART_LENGTH),
          prfOutputOf(prfOutput),
          sender.activityId,
        ),
    ),
    "bitwarden.signOut": optionsOnly.ack(({ accountId }, sender) =>
      bitwarden.signOut(requireText(accountId, "accountId"), sender.activityId),
    ),
    "bitwarden.sync": optionsOnly.ack(async ({ accountId }, sender) => {
      const account = await knownAccount(accountId)
      if (!account.unlocked) throw new VaultError("Locked", "locked")
      await bitwarden.sync(account.id, sender.activityId)
    }),
    "bitwarden.renameAccount": optionsOnly.ack(async ({ accountId, name }) => {
      const account = await knownAccount(accountId)
      await bitwarden.renameAccount(
        account.id,
        requireText(name, "name", MAX_ACCOUNT_NAME_LENGTH),
      )
    }),
    "bitwarden.passwordsLogins": signInPages(({ server, endpoints }, sender) =>
      passwordsLogins(
        providers,
        ...serverArgs(server, endpoints),
        sender.activityId,
      ),
    ),
    "bitwarden.passwordsAvailability": signInPages(({ server, endpoints }) =>
      passwordsAvailability(providers, ...serverArgs(server, endpoints)),
    ),
    "bitwarden.signInFromPasswords": signInPages(
      ({ server, endpoints, loginId }, sender) =>
        signInFromPasswords(
          providers,
          signInFlow,
          ...serverArgs(server, endpoints),
          requireText(loginId, "loginId"),
          sender.activityId,
        ),
    ),
    "bitwarden.signIn": signInPages(
      ({ server, endpoints, email, password }, sender) => {
        const [address, customEndpoints] = serverArgs(server, endpoints)
        return signInFlow.signIn(
          address,
          {
            email: requireText(email, "email").trim(),
            password: requireText(password, "password"),
          },
          customEndpoints,
          sender.activityId,
        )
      },
    ),
    "bitwarden.signInWithPasskey": signInPages(
      async ({ server, endpoints }, sender) => ({
        accountId: await signInWithPasskey(
          signInFlow,
          ...serverArgs(server, endpoints),
          sender.activityId,
        ),
      }),
    ),
    "bitwarden.pendingSignIn": signInPages(() => signInFlow.pendingSignIn()),
    "bitwarden.sendEmailCode": signInPages.ack((_, sender) =>
      signInFlow.sendEmailCode(sender.activityId),
    ),
    "bitwarden.submitSecondStep": signInPages(
      async ({ method, code }, sender) => ({
        accountId: await signInFlow.submitSecondStep(
          codeSecondStepMethod(method),
          requireText(code, "code", MAX_SECOND_STEP_CODE_LENGTH),
          sender.activityId,
        ),
      }),
    ),
    "bitwarden.signInWithSecurityKey": signInPages(async (_, sender) => ({
      accountId: await signInWithSecurityKey(signInFlow, sender.activityId),
    })),
    "bitwarden.cancelSignIn": signInPages.ack(() => signInFlow.cancelSignIn()),
  } satisfies Partial<Handlers<BackgroundApi>>
}
