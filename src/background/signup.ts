import { aliasChoices, aliasHistory } from "@/lib/alias-methods"
import { type AliasMethod, isForwardingService } from "@/lib/email-forwarding"
import { configuredServices } from "@/lib/forwarding-settings"
import {
  defaultUsernameOptions,
  generateUsername,
  generatorChoicesItem,
  loadWords,
} from "@/lib/generator"
import { VaultError } from "@/lib/providers/types"
import { serialQueue } from "@/lib/serial-queue"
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
    const { enabled, first: global } = aliasChoices(choices, services)
    const last =
      choices.rememberSiteAlias && global
        ? (await aliasHistory.getValue()).find(
            (entry) => entry.host === page.hostname,
          )?.method
        : undefined
    const first = last && enabled.includes(last) ? last : global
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

const save = serialQueue()
export function rememberAlias(host: string, method: AliasMethod) {
  return save(async () => {
    if (!(await generatorChoicesItem.getValue()).rememberSiteAlias) return
    const others = (await aliasHistory.getValue()).filter(
      (entry) => entry.host !== host,
    )
    await aliasHistory.setValue([{ host, method }, ...others.slice(0, 199)])
    if (!(await generatorChoicesItem.getValue()).rememberSiteAlias)
      await aliasHistory.removeValue()
  })
}
