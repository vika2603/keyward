import { storage } from "wxt/utils/storage"
import type { AliasMethod, ForwardingService } from "./email-forwarding"
import {
  defaultUsernameOptions,
  type GeneratorChoices,
  localAliasParts,
} from "./generator"

export function aliasChoices(
  choices: GeneratorChoices,
  services: readonly ForwardingService[],
) {
  const username = { ...defaultUsernameOptions, ...choices.username }
  const configured: AliasMethod[] = [...services]
  for (const type of ["plusEmail", "catchAll"] as const) {
    if (localAliasParts({ ...username, type })) configured.push(type)
  }
  const enabled = configured.filter(
    (method) => !choices.hiddenAliases?.includes(method),
  )
  const type = choices.registrationType ?? username.type
  const preferred =
    type === "forwarded"
      ? (choices.registrationService ?? username.forwardingService)
      : type
  // Preserve an explicit opt-out. On a fresh install the first configured method is usable immediately.
  let first = enabled[0]
  if (preferred !== "word" && enabled.includes(preferred)) first = preferred
  if (choices.registrationType === "word") first = undefined
  return { configured, enabled, first }
}

export const aliasHistory = storage.defineItem<
  { host: string; method: AliasMethod }[]
>("local:aliasHistory", { fallback: [] })
