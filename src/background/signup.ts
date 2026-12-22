import { isForwardingService } from "@/lib/email-forwarding"
import {
  defaultUsernameOptions,
  generateUsername,
  generatorChoicesItem,
  loadWords,
  localAliasParts,
  type UsernameOptions,
} from "@/lib/generator"
import { isRecord } from "@/lib/guards"
import { VaultError } from "@/lib/providers/types"
import { isLoopbackHost } from "@/lib/site"
import type { SignupOffer, SignupValues } from "./api"
import { type ForwardingStore, forwardedEmail } from "./forwarding"
import { addHistory } from "./history"
import type { MenuSession } from "./overlays"
import { pageKeyOf } from "./recent-generated"

export function canOfferSignup(session: MenuSession, page: URL) {
  return (
    session.newPassword &&
    session.frameId === 0 &&
    (page.protocol === "https:" || isLoopbackHost(page.hostname))
  )
}

function offerFor(
  session: MenuSession,
  options: UsernameOptions,
): SignupOffer | undefined {
  const fields = session.fieldRules?.signup
  if (!fields) return
  const offer: SignupOffer = { username: fields.username }
  const state = session.fieldRules?.passwordState
  if (state === "partial" || state === "filled") offer.identityOnly = true
  if (fields.email) {
    if (
      options.type === "forwarded" &&
      isForwardingService(options.forwardingService)
    )
      offer.email = options.forwardingService
    if (
      (options.type === "plusEmail" || options.type === "catchAll") &&
      localAliasParts(options)
    )
      offer.email = options.type
  }
  return offer.email || offer.username ? offer : undefined
}

async function signupOptions() {
  return {
    ...defaultUsernameOptions,
    ...(await generatorChoicesItem.getValue()).username,
  }
}

export async function signupOffer(session: MenuSession, page: URL) {
  if (!canOfferSignup(session, page) || !session.fieldRules?.signup) return
  return offerFor(session, await signupOptions())
}

/** A provider request is only made for the exact action the user chose. */
export async function prepareSignup(
  session: MenuSession,
  page: URL,
  offer: unknown,
  store: ForwardingStore,
): Promise<SignupValues> {
  const options = await signupOptions()
  const current = offerFor(session, options)
  if (
    !canOfferSignup(session, page) ||
    session.suggestionPage !== pageKeyOf(page) ||
    !current ||
    !isRecord(offer) ||
    current.identityOnly !== offer.identityOnly ||
    current.username !== offer.username ||
    current.email !== offer.email
  )
    throw new VaultError("Registration changed", "pageChanged")
  const values: SignupValues = { token: session.token }
  if (current.identityOnly) values.identityOnly = true
  if (current.username) {
    const word = generateUsername(
      { ...options, type: "word" },
      await loadWords(),
    )
    if (!word)
      throw new VaultError("Cannot generate a username", "invalidInput")
    values.username = word
  }
  if (current.email) {
    if (isForwardingService(current.email)) {
      values.email = await forwardedEmail(
        store,
        current.email,
        options.forwardingAccountId || undefined,
        page.hostname,
      )
    } else {
      const email = generateUsername(options, [])
      if (!email) throw new VaultError("Invalid alias settings", "invalidInput")
      values.email = email
      await addHistory(email, page.hostname, "username")
    }
  }
  if (values.username)
    await addHistory(values.username, page.hostname, "username")
  return values
}
