import { HttpAuth } from "../http-auth"
import { PasskeyPrompt } from "../passkey-prompt"
import { fakeProviders, idleNamedProviders } from "../test-support"
import { createHandlers } from "."

/** Build isolated request handlers with no browser chooser or native helper. */
export function testHandlers(
  providers = fakeProviders().providers,
  named = idleNamedProviders(),
) {
  const noop = async () => {}
  return createHandlers(
    providers,
    named,
    new HttpAuth(providers, noop, noop),
    undefined,
    new PasskeyPrompt(providers, noop),
  )
}
