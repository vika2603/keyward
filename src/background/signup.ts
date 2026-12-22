import { isForwardingService } from "@/lib/email-forwarding"
import { forwardingReady } from "@/lib/forwarding-settings"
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
export async function registrationPreview(session: MenuSession, page: URL) {
  if (!session.signupField || !topLevelRegistration(session, page))
    throw new VaultError("Not a registration form", "invalidInput")
  const choices = await generatorChoicesItem.getValue()
  const options = {
    ...defaultUsernameOptions,
    ...choices.username,
  }
  if (session.signupField === "email") {
    options.type = choices.registrationType ?? options.type
    if (
      options.type === "forwarded" &&
      isForwardingService(options.forwardingService) &&
      (await forwardingReady(options.forwardingService))
    ) {
      const forwarding = options.forwardingService
      return { emailAction: forwarding, forwarding }
    }
    if (options.type === "plusEmail" || options.type === "catchAll") {
      const suggestion = generateUsername(options, [])
      if (suggestion) return { suggestion }
    }
    return { emailAction: "setup" as const }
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
