import {
  type ForwardingService,
  isForwardingService,
} from "@/lib/email-forwarding"
import { configuredServices } from "@/lib/forwarding-settings"
import type { Handlers } from "@/lib/messaging"
import { VaultError } from "@/lib/providers/types"
import type { BackgroundApi } from "../api"
import { copyText } from "../clipboard"
import { forwardedEmail } from "../forwarding"
import {
  addHistory,
  addShownNow,
  addWhenSettled,
  clearHistory,
  listHistory,
  settleNow,
} from "../history"
import { activeHost, connectPages, popupOnly } from "./request-context"
import { generatorKind, requireText, siteInput } from "./validation"

function forwardingService(value: unknown): ForwardingService {
  if (!isForwardingService(value))
    throw new VaultError("Unknown forwarding service", "invalidInput")
  return value
}

export function generatorHandlers() {
  return {
    "generator.host": {
      allow: popupOnly,
      handle: (_, sender) => activeHost(sender),
    },
    "generator.copy": {
      allow: popupOnly,
      handle: async ({ password }, sender) => {
        const checkedPassword = requireText(password, "password")
        await copyText(checkedPassword, true, sender.activityId)
        await addHistory(checkedPassword, await activeHost(sender))
        return null
      },
    },
    "generator.record": {
      allow: popupOnly,
      handle: async ({ password, site }) => {
        const checkedPassword = requireText(password, "password")
        const host = siteInput(site)?.hostname
        await addHistory(checkedPassword, host ?? null)
        return null
      },
    },
    "generator.shown": {
      allow: popupOnly,
      handle: async ({ value, kind, settle }, sender) => {
        const checkedValue = requireText(value, "value")
        const checkedKind = generatorKind(kind)
        // Nothing is awaited before these, so values are taken in the order the popup showed them.
        const host = () => activeHost(sender)
        if (settle === true) addWhenSettled(checkedValue, checkedKind, host)
        else await addShownNow(checkedValue, checkedKind, host)
        return null
      },
    },
    "history.list": {
      allow: popupOnly,
      handle: async () => {
        await settleNow()
        return listHistory()
      },
    },
    "history.copy": {
      allow: popupOnly,
      handle: async ({ id }, sender) => {
        const entry = (await listHistory()).find(
          (candidate) => candidate.id === id,
        )
        if (!entry) throw new VaultError("Unknown entry", "notFound")
        // A username is not a secret, so it stays on the clipboard.
        await copyText(
          entry.value,
          entry.kind !== "username",
          sender.activityId,
        )
        return null
      },
    },
    "history.clear": {
      allow: popupOnly,
      handle: async () => {
        await clearHistory()
        return null
      },
    },
    "generator.forwardingStatus": {
      allow: connectPages,
      handle: configuredServices,
    },
    "generator.forwardedEmail": {
      allow: popupOnly,
      handle: async ({ service }, sender) => {
        const alias = await forwardedEmail(
          forwardingService(service),
          await activeHost(sender),
          sender.activityId,
        )
        return { alias }
      },
    },
  } satisfies Partial<Handlers<BackgroundApi>>
}
