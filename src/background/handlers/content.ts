import { diagnostics } from "@/lib/diagnostics"
import { isLoginMethod } from "@/lib/login-method"
import type { Handlers } from "@/lib/messaging"
import { fieldRulesFrom } from "@/lib/password-rules"
import { getSettings, siteSettingsFor, updateSettings } from "@/lib/settings"
import { isPanelOffset } from "@/lib/side-panel"
import type { BackgroundApi } from "../api"
import { contentConfig, hasCodes } from "../autofill"
import { forgetCandidate, offerCandidate } from "../code-setup"
import { MAX_PASSWORD_LENGTH } from "../limits"
import { rememberLoginChoice } from "../login-method"
import { menuSessions } from "../overlays"
import { sendToFrame, webPage } from "../page"
import type { Providers } from "../providers"
import { onSubmitted, showPrompt } from "../save-prompt"
import { isPaused } from "../site-pause"
import type { SubmissionGate } from "../submission-gate"
import { parsePasskeyGetRequest } from "./passkeys"
import { closeMenu, tabFrame } from "./request-context"
import { contentOnly } from "./senders"
import { fieldKind, optionalText, requireText } from "./validation"

export function contentHandlers(
  providers: Providers,
  submissionGate?: SubmissionGate,
) {
  return {
    "content.codeCandidate": contentOnly((candidate, sender) => {
      const { tabId, frameId } = tabFrame(sender)
      return offerCandidate(tabId, frameId, candidate)
    }),
    "content.loginChoice": contentOnly(async ({ method }, sender) => {
      const { tabId, frameId } = tabFrame(sender)
      const page = webPage(sender.url)
      if (frameId !== 0 || !page || !isLoginMethod(method)) return null
      if (
        !siteSettingsFor(await getSettings(), page.hostname).enabled ||
        (await isPaused(tabId, page.hostname, frameId))
      )
        return null
      if (await rememberLoginChoice(page.origin, method))
        await sendToFrame(tabId, 0, { type: "config.changed" }).catch(() => {})
      return null
    }),
    "content.init": contentOnly((_, sender) => {
      const { tabId, frameId } = tabFrame(sender)
      return contentConfig(
        providers,
        tabId,
        frameId,
        sender.tab?.windowId,
        sender.activityId,
      )
    }),
    "content.setSidePanel": contentOnly(async ({ expanded }, sender) => {
      const { frameId } = tabFrame(sender)
      const windowId = sender.tab?.windowId
      if (frameId !== 0 || windowId === undefined) return null
      // Chrome needs the click's user activation. Do not await a lookup before open.
      if (expanded === true) await browser.sidePanel.open({ windowId })
      else if (expanded === false) await browser.sidePanel.close({ windowId })
      return null
    }),
    "content.movePanelButton": contentOnly.ack(async ({ offset }, sender) => {
      if (tabFrame(sender).frameId === 0 && isPanelOffset(offset))
        await updateSettings({ panelButtonOffset: offset })
    }),
    "content.openMenu": contentOnly(
      async (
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
    ),
    "content.hasCodes": contentOnly((_, sender) => {
      const { tabId, frameId } = tabFrame(sender)
      return hasCodes(providers, tabId, frameId, sender.activityId)
    }),
    "content.closeMenu": contentOnly.ack(async ({ token }, sender) => {
      const { tabId, frameId } = tabFrame(sender)
      const dismissed = await menuSessions.dismiss(tabId, frameId, token)
      if (sender.activityId !== undefined) sender.menuDismissed = dismissed
    }),
    "content.expectSubmission": contentOnly(() => {
      submissionGate?.expect()
      return null
    }),
    "content.submitted": contentOnly.ack(
      async (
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
          await submissionGate.submit(
            tabId,
            frameId,
            submitted,
            undefined,
            sender.activityId,
          )
        } else {
          await onSubmitted(
            providers,
            tabId,
            frameId,
            submitted,
            undefined,
            diagnostics.context(sender.activityId),
          )
        }
      },
    ),
    "content.ready": contentOnly(async (_, sender) => {
      const { tabId, frameId } = tabFrame(sender)
      if (frameId !== 0) return null
      submissionGate?.onPageReady(tabId)
      void forgetCandidate(tabId).catch(() => {})
      await showPrompt(tabId, sender.activityId)
      return null
    }),
  } satisfies Partial<Handlers<BackgroundApi>>
}
