import type { Handlers } from "@/lib/messaging"
import type { BitwardenProvider } from "@/lib/providers/bitwarden/bitwarden-provider"
import type { BackgroundApi } from "../api"
import { MAX_PASSWORD_LENGTH } from "../limits"
import { promptPasskeyUnlock, unlockAndSavePrompt } from "../locked-save"
import { promptSessions } from "../overlays"
import { sendToFrame } from "../page"
import type { Providers } from "../providers"
import {
  closePrompt,
  confirmPrompt,
  neverForSite,
  promptFolders,
  promptState,
} from "../save-prompt"
import {
  optionalFolderId,
  optionalStringList,
  optionalText,
  passkeyUnlockAnswer,
  requireFiniteNumber,
  requireText,
} from "./validation"

export function promptHandlers(
  providers: Providers,
  bitwarden: BitwardenProvider,
) {
  return {
    "prompt.state": {
      allow: ["savePrompt"],
      handle: async ({ token }, sender) =>
        promptState(providers, await promptSessions.claim(sender, token)),
    },
    "prompt.confirm": {
      allow: ["savePrompt"],
      handle: async (
        { token, targetId, targetIds, username, password, name, folderId },
        sender,
      ) => {
        await confirmPrompt(
          providers,
          await promptSessions.claim(sender, token),
          optionalText(targetId, "targetId"),
          {
            username: optionalText(username, "username") ?? undefined,
            password:
              optionalText(password, "password", MAX_PASSWORD_LENGTH) ??
              undefined,
            name: requireText(name ?? "", "name"),
            folderId: optionalFolderId(folderId),
            targetIds: optionalStringList(targetIds, "targetIds"),
          },
        )
        return null
      },
    },
    "prompt.unlockAndSave": {
      allow: ["savePrompt"],
      handle: async (
        { token, vaultId, masterPassword, passkey, username, password, name },
        sender,
      ) =>
        unlockAndSavePrompt(
          providers,
          bitwarden,
          await promptSessions.claim(sender, token),
          {
            vaultId: requireText(vaultId, "vaultId"),
            masterPassword:
              optionalText(masterPassword, "masterPassword") ?? undefined,
            passkey:
              passkey === undefined ? undefined : passkeyUnlockAnswer(passkey),
            username: optionalText(username, "username") ?? undefined,
            password:
              optionalText(password, "password", MAX_PASSWORD_LENGTH) ??
              undefined,
            name: requireText(name ?? "", "name"),
          },
        ),
    },
    "prompt.passkeyUnlock": {
      allow: ["savePrompt"],
      handle: async ({ token, vaultId }, sender) =>
        promptPasskeyUnlock(
          providers,
          bitwarden,
          await promptSessions.claim(sender, token),
          requireText(vaultId, "vaultId"),
        ),
    },
    "prompt.folders": {
      allow: ["savePrompt"],
      handle: async ({ token, vaultId }, sender) =>
        promptFolders(
          providers,
          await promptSessions.claim(sender, token),
          requireText(vaultId, "vaultId"),
        ),
    },
    "prompt.never": {
      allow: ["savePrompt"],
      handle: async ({ token }, sender) => {
        await neverForSite(await promptSessions.claim(sender, token))
        return null
      },
    },
    "prompt.close": {
      allow: ["savePrompt"],
      handle: async ({ token }, sender) => {
        await closePrompt((await promptSessions.claim(sender, token)).tabId)
        return null
      },
    },
    "prompt.resize": {
      allow: ["savePrompt"],
      handle: async ({ token, height }, sender) => {
        const session = await promptSessions.claim(sender, token)
        await sendToFrame(session.tabId, session.frameId, {
          type: "prompt.resize",
          height: requireFiniteNumber(height, "height"),
        })
        return null
      },
    },
  } satisfies Partial<Handlers<BackgroundApi>>
}
