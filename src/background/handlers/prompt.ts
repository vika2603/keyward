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
import { overlay } from "./senders"
import {
  optionalFolderId,
  optionalStringList,
  optionalText,
  passkeyUnlockAnswer,
  requireFiniteNumber,
  requireText,
} from "./validation"

const promptOnly = overlay("savePrompt", promptSessions)

function promptFields(input: {
  username?: unknown
  password?: unknown
  name?: unknown
}) {
  return {
    username: optionalText(input.username, "username") ?? undefined,
    password:
      optionalText(input.password, "password", MAX_PASSWORD_LENGTH) ??
      undefined,
    name: requireText(input.name ?? "", "name"),
  }
}

export function promptHandlers(providers: Providers) {
  return {
    "prompt.state": promptOnly((session) => promptState(providers, session)),
    "prompt.confirm": promptOnly.ack((session, input, { activityId }) =>
      confirmPrompt(
        providers,
        session,
        optionalText(input.targetId, "targetId"),
        {
          ...promptFields(input),
          folderId: optionalFolderId(input.folderId),
          targetIds: optionalStringList(input.targetIds, "targetIds"),
        },
        activityId,
      ),
    ),
    "prompt.unlockAndSave": promptOnly((session, input, { activityId }) =>
      unlockAndSavePrompt(
        providers,
        session,
        {
          vaultId: requireText(input.vaultId, "vaultId"),
          masterPassword:
            optionalText(input.masterPassword, "masterPassword") ?? undefined,
          passkey:
            input.passkey === undefined
              ? undefined
              : passkeyUnlockAnswer(input.passkey),
          ...promptFields(input),
        },
        activityId,
      ),
    ),
    "prompt.passkeyUnlock": promptOnly((session, { vaultId }) =>
      promptPasskeyUnlock(providers, session, requireText(vaultId, "vaultId")),
    ),
    "prompt.folders": promptOnly((session, { vaultId }) =>
      promptFolders(providers, session, requireText(vaultId, "vaultId")),
    ),
    "prompt.never": promptOnly.ack((session) => neverForSite(session)),
    "prompt.close": promptOnly.ack((session) => closePrompt(session.tabId)),
    "prompt.resize": promptOnly.ack(async (session, { height }) => {
      await sendToFrame(session.tabId, session.frameId, {
        type: "prompt.resize",
        height: requireFiniteNumber(height, "height"),
      })
    }),
  } satisfies Partial<Handlers<BackgroundApi>>
}
