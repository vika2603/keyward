import { aliasChoices } from "@/lib/alias-methods"
import { type AliasMethod, isForwardingService } from "@/lib/email-forwarding"
import { configuredServices } from "@/lib/forwarding-settings"
import {
  defaultUsernameOptions,
  generateUsername,
  generatorChoicesItem,
  loadWords,
} from "@/lib/generator"
import { VaultError } from "@/lib/providers/types"
import { isLoopbackHost } from "@/lib/site"
import type { MenuSession } from "./overlays"

function topLevelRegistration(session: MenuSession, page: URL) {
  return (
    session.frameId === 0 &&
    (page.protocol === "https:" || isLoopbackHost(page.hostname))
  )
}

export function canSavePasswordRule(session: MenuSession, page: URL) {
  return session.newPassword && topLevelRegistration(session, page)
}

/** Keep provider creation out of previews. The user must choose it explicitly. */
export async function registrationPreview(
  session: MenuSession,
  page: URL,
  requested?: AliasMethod,
) {
  if (!session.signupField || !topLevelRegistration(session, page))
    throw new VaultError("Not a registration form", "invalidInput")
  const [choices, services] = await Promise.all([
    generatorChoicesItem.getValue(),
    session.signupField === "email" ? configuredServices() : [],
  ])
  const options = { ...defaultUsernameOptions, ...choices.username }
  if (session.signupField === "email") {
    const { enabled, first } = aliasChoices(choices, services)
    const aliasMethods = first
      ? [first, ...enabled.filter((method) => method !== first)]
      : []
    if (requested !== undefined && !aliasMethods.includes(requested))
      throw new VaultError("Alias method is unavailable", "pageChanged")
    const alias = requested ?? first
    if (!alias) return { emailAction: "setup" as const, aliasMethods }
    if (isForwardingService(alias))
      return { emailAction: alias, alias, aliasMethods }
    const suggestion = generateUsername({ ...options, type: alias }, [])
    if (!suggestion) throw new VaultError("Invalid address", "invalidInput")
    return { suggestion, alias, aliasMethods }
  }
  const words = await loadWords()
  const wordOptions = { ...options, type: "word" as const }
  let suggestion = generateUsername(wordOptions, words)
  if (suggestion === session.usernamePreview)
    suggestion = generateUsername(wordOptions, words)
  if (!suggestion)
    throw new VaultError("Cannot generate a username", "invalidInput")
  return { suggestion }
}
