import type { Handlers } from "@/lib/messaging"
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
import { promptOnly } from "./senders"
import {
  optionalFolderId,
  optionalStringList,
  optionalText,
  passkeyUnlockAnswer,
  requireFiniteNumber,
  requireText,
} from "./validation"

export function promptHandlers(providers: Providers) {
  const optionalPassword = (value: unknown) =>
    optionalText(value, "password", MAX_PASSWORD_LENGTH) ?? undefined
  const optionalUsername = (value: unknown) =>
    optionalText(value, "username") ?? undefined
  return {
    "prompt.state": promptOnly(async ({ token }, sender) =>
      promptState(providers, await promptSessions.claim(sender, token)),
    ),
    "prompt.confirm": promptOnly.ack(
      async (
        { token, targetId, targetIds, username, password, name, folderId },
        sender,
      ) =>
        confirmPrompt(
          providers,
          await promptSessions.claim(sender, token),
          optionalText(targetId, "targetId"),
          {
            username: optionalUsername(username),
            password: optionalPassword(password),
            name: requireText(name ?? "", "name"),
            folderId: optionalFolderId(folderId),
            targetIds: optionalStringList(targetIds, "targetIds"),
          },
          sender.activityId,
        ),
    ),
    "prompt.unlockAndSave": promptOnly(
      async (
        { token, vaultId, masterPassword, passkey, username, password, name },
        sender,
      ) =>
        unlockAndSavePrompt(
          providers,
          await promptSessions.claim(sender, token),
          {
            vaultId: requireText(vaultId, "vaultId"),
            masterPassword:
              optionalText(masterPassword, "masterPassword") ?? undefined,
            passkey:
              passkey === undefined ? undefined : passkeyUnlockAnswer(passkey),
            username: optionalUsername(username),
            password: optionalPassword(password),
            name: requireText(name ?? "", "name"),
          },
          sender.activityId,
        ),
    ),
    "prompt.passkeyUnlock": promptOnly(async ({ token, vaultId }, sender) =>
      promptPasskeyUnlock(
        providers,
        await promptSessions.claim(sender, token),
        requireText(vaultId, "vaultId"),
      ),
    ),
    "prompt.folders": promptOnly(async ({ token, vaultId }, sender) =>
      promptFolders(
        providers,
        await promptSessions.claim(sender, token),
        requireText(vaultId, "vaultId"),
      ),
    ),
    "prompt.never": promptOnly.ack(async ({ token }, sender) =>
      neverForSite(await promptSessions.claim(sender, token)),
    ),
    "prompt.close": promptOnly.ack(async ({ token }, sender) =>
      closePrompt((await promptSessions.claim(sender, token)).tabId),
    ),
    "prompt.resize": promptOnly.ack(async ({ token, height }, sender) => {
      const session = await promptSessions.claim(sender, token)
      await sendToFrame(session.tabId, session.frameId, {
        type: "prompt.resize",
        height: requireFiniteNumber(height, "height"),
      })
    }),
  } satisfies Partial<Handlers<BackgroundApi>>
}
