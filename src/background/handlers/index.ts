import type { Handlers } from "@/lib/messaging"
import type { AppleProvider } from "@/lib/providers/apple/apple-provider"
import type { BitwardenProvider } from "@/lib/providers/bitwarden/bitwarden-provider"
import type { BackgroundApi } from "../api"
import type { HttpAuth } from "../http-auth"
import type { PasskeyPrompt } from "../passkey-prompt"
import type { Providers } from "../providers"
import type { SubmissionGate } from "../submission-gate"
import { appleHandlers } from "./apple"
import { bitwardenHandlers } from "./bitwarden"
import { codeSetupHandlers } from "./code-setup"
import { contentHandlers } from "./content"
import { generatorHandlers } from "./generator"
import { httpAuthHandlers } from "./http-auth"
import { menuHandlers } from "./menu"
import { passkeyHandlers } from "./passkeys"
import { popupItemHandlers } from "./popup-items"
import { popupNoteHandlers } from "./popup-notes"
import { popupSaveHandlers } from "./popup-save"
import { promptHandlers } from "./prompt"
import { transferHandlers } from "./transfer"
import { vaultToolHandlers } from "./vault-tools"
import { welcomeHandlers } from "./welcome"

/** The providers whose own requests, such as pairing or signing in, name them directly. */
export interface NamedProviders {
  apple: AppleProvider
  bitwarden: BitwardenProvider
}

/**
 * The background's answers to requests from the popup, the options page, the pages that set Keyward
 * up, the in-page overlays and the content scripts, one module per sender and subject. Only the requests of one provider reach
 * it by name; every other request goes through `providers`.
 */
export function createHandlers(
  providers: Providers,
  named: NamedProviders,
  httpAuth: HttpAuth,
  submissionGate: SubmissionGate | undefined,
  passkeyPrompt: PasskeyPrompt,
): Handlers<BackgroundApi> {
  return {
    ...popupItemHandlers(providers, {
      httpAuth,
      passkeyPrompt,
    }),
    ...popupNoteHandlers(providers),
    ...popupSaveHandlers(providers),
    ...transferHandlers(providers),
    ...codeSetupHandlers(providers),
    ...vaultToolHandlers(providers),
    ...appleHandlers(named.apple),
    ...bitwardenHandlers(named.bitwarden, providers),
    ...generatorHandlers(),
    ...menuHandlers(providers),
    ...promptHandlers(providers),
    ...contentHandlers(providers, submissionGate),
    ...welcomeHandlers(),
    ...httpAuthHandlers(httpAuth),
    ...passkeyHandlers(passkeyPrompt),
  }
}
