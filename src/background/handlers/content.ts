import type { Handlers } from "@/lib/messaging"
import { fieldRulesFrom } from "@/lib/password-rules"
import type { BackgroundApi } from "../api"
import { contentConfig, hasCodes } from "../autofill"
import { forgetCandidate, offerCandidate } from "../code-setup"
import { MAX_PASSWORD_LENGTH } from "../limits"
import { menuSessions } from "../overlays"
import type { Providers } from "../providers"
import { onSubmitted, showPrompt } from "../save-prompt"
import type { SubmissionGate } from "../submission-gate"
import { parsePasskeyGetRequest } from "./passkeys"
import { closeMenu, tabFrame } from "./request-context"
import { fieldKind, optionalText, requireText } from "./validation"

export function contentHandlers(
  providers: Providers,
  submissionGate?: SubmissionGate,
) {
  return {
    "content.codeCandidate": {
      allow: ["contentScript"],
      handle: (candidate, sender) => {
        const { tabId, frameId } = tabFrame(sender)
        return offerCandidate(tabId, frameId, candidate)
      },
    },
    "content.init": {
      allow: ["contentScript"],
      handle: (_, sender) => {
        const { tabId, frameId } = tabFrame(sender)
        return contentConfig(providers, tabId, frameId)
      },
    },
    "content.openMenu": {
      allow: ["contentScript"],
      handle: async (
        { kind, newPassword, signupField, fieldRules, passkey, passkeyRequest },
        sender,
      ) => {
        const { tabId, frameId } = tabFrame(sender)
        const token = crypto.randomUUID()
        const previous = await menuSessions.open({
          tabId,
          frameId,
          token,
          overlayFrameId: null,
          kind: fieldKind(kind),
          newPassword: newPassword === true,
          signupField:
            (signupField === "username" || signupField === "email") &&
            !newPassword &&
            frameId === 0 &&
            kind === "login"
              ? signupField
              : undefined,
          fieldRules: fieldRulesFrom(fieldRules),
          passkey: passkey === true && fieldKind(kind) === "login",
          passkeyRequest:
            passkey === true && fieldKind(kind) === "login" && passkeyRequest
              ? parsePasskeyGetRequest(passkeyRequest)
              : null,
        })
        if (previous && previous.frameId !== frameId) await closeMenu(previous)
        return { token }
      },
    },
    "content.hasCodes": {
      allow: ["contentScript"],
      handle: (_, sender) => {
        const { tabId, frameId } = tabFrame(sender)
        return hasCodes(providers, tabId, frameId)
      },
    },
    "content.closeMenu": {
      allow: ["contentScript"],
      handle: async ({ token }, sender) => {
        const { tabId, frameId } = tabFrame(sender)
        await menuSessions.dismiss(tabId, frameId, token)
        return null
      },
    },
    "content.expectSubmission": {
      allow: ["contentScript"],
      handle: () => {
        submissionGate?.expect()
        return null
      },
    },
    "content.submitted": {
      allow: ["contentScript"],
      handle: async (
        { username, password, newPassword, currentPassword, usernameOnPage },
        sender,
      ) => {
        const { tabId, frameId } = tabFrame(sender)
        const submitted = {
          username: requireText(username, "username"),
          password: requireText(password, "password", MAX_PASSWORD_LENGTH),
          newPassword: newPassword === true,
          currentPassword:
            optionalText(
              currentPassword,
              "currentPassword",
              MAX_PASSWORD_LENGTH,
            ) ?? undefined,
          usernameOnPage:
            optionalText(usernameOnPage, "usernameOnPage") ?? undefined,
        }
        if (submissionGate) {
          await submissionGate.submit(tabId, frameId, submitted)
        } else {
          await onSubmitted(providers, tabId, frameId, submitted)
        }
        return null
      },
    },
    "content.ready": {
      allow: ["contentScript"],
      handle: async (_, sender) => {
        const { tabId, frameId } = tabFrame(sender)
        if (frameId !== 0) return null
        submissionGate?.onPageReady(tabId)
        void forgetCandidate(tabId).catch(() => {})
        await showPrompt(tabId)
        return null
      },
    },
  } satisfies Partial<Handlers<BackgroundApi>>
}
