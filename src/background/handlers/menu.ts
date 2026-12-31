import { diagnostics } from "@/lib/diagnostics"
import { isForwardingService } from "@/lib/email-forwarding"
import { samePasswordOptions } from "@/lib/generator"
import type { Handlers } from "@/lib/messaging"
import type { PasskeyGetRequest } from "@/lib/passkeys/types"
import {
  passwordProfileFor,
  saveSuggestedOptions,
  suggestedSiteOptions,
} from "@/lib/password-profile"
import { VaultError } from "@/lib/providers/types"
import { PAIR_IN_PANEL } from "@/lib/side-panel"
import { siteDomainOf } from "@/lib/site"
import type { BackgroundApi } from "../api"
import {
  fillCode,
  fillLogin,
  fillNewPassword,
  fillRegistrationField,
} from "../autofill"
import { menuState, menuSuggestion } from "../menu-state"
import { type MenuSession, menuSessions } from "../overlays"
import { frameUrl, sendToFrame } from "../page"
import { openPopup } from "../popup-window"
import type { Providers } from "../providers"
import {
  forgetGenerated,
  pageKeyOf,
  recallGenerated,
} from "../recent-generated"
import { forgetRegistration, registrationDraft } from "../registration-draft"
import { canSavePasswordRule } from "../signup"
import { namedVault } from "./capabilities"
import { closeMenu } from "./request-context"
import { overlay } from "./senders"
import { requireFiniteNumber, requireText } from "./validation"

const menuOnly = overlay("menu", menuSessions)

async function menuPage(
  { tabId, frameId }: MenuSession,
  message = "The frame is not a web page",
) {
  const page = await frameUrl(tabId, frameId)
  if (!page) throw new VaultError(message, "notWebPage")
  return page
}

export function menuHandlers(providers: Providers) {
  return {
    "menu.state": menuOnly(async (session, { part, alias }, sender) => {
      const page = await menuPage(session)
      if (
        part !== undefined &&
        part !== "initial" &&
        part !== "accounts" &&
        part !== "suggestion"
      )
        throw new VaultError("Unknown menu request", "invalidInput")
      if (
        alias !== undefined &&
        (part !== "suggestion" ||
          session.signupField !== "email" ||
          (alias !== "plusEmail" &&
            alias !== "catchAll" &&
            !isForwardingService(alias)))
      )
        throw new VaultError("Unknown alias choice", "invalidInput")
      return menuState(providers, session, page, part, alias, sender.activityId)
    }),
    "menu.viewLogin": menuOnly.ack(
      async (session, { vaultId, loginId }, sender) => {
        if (!session.newPassword)
          throw new VaultError("Not a new password menu", "invalidInput")
        const page = await menuPage(session, "Missing page")
        // The popup rechecks the active tab, origin, vault and login before showing details.
        const target = {
          name: "menuLogin" as const,
          tabId: session.tabId,
          origin: page.origin,
          vaultId: requireText(vaultId, "vaultId"),
          loginId: requireText(loginId, "loginId"),
          edit: false,
        }
        await closeMenu(session, false, sender.activityId)
        await openPopup(target)
      },
    ),
    "menu.fill": menuOnly.ack(
      async (session, { vaultId, loginId, confirmInsecure }, sender) => {
        const vault = requireText(vaultId, "vaultId")
        const login = requireText(loginId, "loginId")
        if (session.kind === "code") {
          await fillCode(
            providers,
            session.tabId,
            session.frameId,
            vault,
            login,
            session.token,
            sender.activityId,
          )
        } else {
          await fillLogin(
            providers,
            session.tabId,
            session.frameId,
            vault,
            login,
            {
              allowInsecureHttp: confirmInsecure === true,
              parentId: sender.activityId,
            },
          )
        }
        await closeMenu(session, false, sender.activityId)
      },
    ),
    "menu.rememberRule": menuOnly.ack(async (session, { suggestion }) => {
      const page = await frameUrl(session.tabId, session.frameId)
      if (
        !page ||
        !canSavePasswordRule(session, page) ||
        !session.suggestion ||
        session.suggestion !== suggestion ||
        session.suggestionPage !== pageKeyOf(page)
      )
        throw new VaultError("Page changed", "pageChanged")
      const profile = await passwordProfileFor(
        page.hostname,
        session.fieldRules,
      )
      const rule = suggestedSiteOptions(profile)
      const cached = await recallGenerated(
        session.tabId,
        siteDomainOf(page.hostname),
      )
      const offered = cached?.preview?.offeredRule
      if (
        !rule ||
        !offered ||
        cached?.filled ||
        cached?.pageKey !== session.suggestionPage ||
        cached.password !== suggestion ||
        !samePasswordOptions(rule, offered)
      )
        throw new VaultError("Rule changed", "pageChanged")
      await saveSuggestedOptions(page.hostname, rule)
    }),
    "menu.registration": menuOnly(
      async (session, { action, started }, sender) => {
        const { tabId, frameId, signupField, newPassword } = session
        const page = await frameUrl(tabId, frameId)
        const invalid = () =>
          new VaultError("Registration changed", "pageChanged")
        if (
          !page ||
          frameId !== 0 ||
          (!signupField && !newPassword) ||
          session.suggestionPage !== pageKeyOf(page)
        )
          throw invalid()
        const draft = await registrationDraft(tabId, page)
        const value = draft?.values[signupField ?? "password"]
        if (!value || draft?.started !== started) throw invalid()
        if (action === "discard") {
          await forgetRegistration(tabId)
          await forgetGenerated(tabId)
          return null
        }
        if (action !== "restore") throw invalid()
        if (signupField)
          await fillRegistrationField(session, undefined, undefined, {
            restored: value,
            parentId: sender.activityId,
          })
        else if (
          session.fieldRules?.passwordState !== "empty" ||
          !(await fillNewPassword(
            tabId,
            frameId,
            value,
            session.suggestionPage,
            session.token,
            sender.activityId,
          ))
        )
          throw invalid()
        await closeMenu(session, false, sender.activityId)
        return null
      },
    ),
    "menu.emailSettings": menuOnly.ack(async (session, _, sender) => {
      if (session.signupField !== "email")
        throw new VaultError("No email field", "invalidInput")
      await closeMenu(session, false, sender.activityId)
      await browser.tabs.create({
        url: browser.runtime.getURL("/options.html#email"),
      })
    }),
    "menu.fillSuggestion": menuOnly(
      async (session, { preview, service }, sender) => {
        if (session.signupField) {
          await fillRegistrationField(session, preview, service, {
            parentId: sender.activityId,
          })
          return null
        }
        if (!session.suggestion)
          throw new VaultError("No password is offered", "invalidInput")
        await fillNewPassword(
          session.tabId,
          session.frameId,
          session.suggestion,
          session.suggestionPage,
          session.token,
          sender.activityId,
        )
        await closeMenu(session, false, sender.activityId)
        return null
      },
    ),
    "menu.regenerateSuggestion": menuOnly(async (session) => {
      if (!session.newPassword)
        throw new VaultError("No suggestion is offered", "invalidInput")
      return menuSuggestion(session, await menuPage(session), true)
    }),
    "menu.usePasskey": menuOnly.ack(async (session, _, sender) => {
      if (!session.passkey)
        throw new VaultError("No passkey sign-in is offered", "invalidInput")
      await sendToFrame(session.tabId, session.frameId, {
        type: "usePasskey",
      })
      await closeMenu(session, false, sender.activityId)
    }),
    "menu.signPasskey": menuOnly.ack(
      async (session, { vaultId, loginId, credentialId }, sender) => {
        if (!session.passkey || !session.passkeyRequest)
          throw new VaultError("No passkey sign-in is offered", "invalidInput")
        const page = await menuPage(session)
        const top =
          session.frameId !== 0 ? await frameUrl(session.tabId, 0) : page
        const rpId = (
          session.passkeyRequest.rpId || page.hostname
        ).toLowerCase()
        const verifiedRequest: PasskeyGetRequest = {
          ...session.passkeyRequest,
          rpId,
          origin: page.origin,
          crossOrigin: top !== null && top.origin !== page.origin,
        }
        const credential = await providers.signPasskey(
          page,
          requireText(vaultId, "vaultId"),
          requireText(loginId, "loginId"),
          requireText(credentialId, "credentialId"),
          verifiedRequest,
          sender.activityId,
        )
        await sendToFrame(session.tabId, session.frameId, {
          type: "resolvePasskey",
          credential,
        })
        await closeMenu(session, false, sender.activityId)
      },
    ),
    "menu.resize": menuOnly.ack(async (session, { height }) => {
      await sendToFrame(session.tabId, session.frameId, {
        type: "menu.resize",
        token: session.token,
        height: requireFiniteNumber(height, "height"),
      })
    }),
    "menu.close": menuOnly.ack((session, { focusField }, sender) =>
      closeMenu(session, focusField === true, sender.activityId),
    ),
    "menu.focusField": menuOnly.ack(async (session) => {
      await sendToFrame(session.tabId, session.frameId, {
        type: "menu.focusField",
        token: session.token,
      }).catch(() => {})
    }),
    "menu.connect": menuOnly(async (_session, { vaultId }, sender) => {
      const vault = namedVault(providers, vaultId)
      const windowId = sender.tab?.windowId
      if (vault.provider.kind === "apple" && windowId !== undefined) {
        const accepted = await browser.runtime
          .sendMessage({
            type: PAIR_IN_PANEL,
            windowId,
            tabId: sender.tab?.id,
            documentId: sender.documentId,
          })
          .catch(() => false)
        if (accepted === true) {
          diagnostics.log("pairing.panel", { parentId: sender.activityId })
          return null
        }
        diagnostics.log("pairing.popup", { parentId: sender.activityId })
      }
      await openPopup({
        name: "connect",
        kind: vault.provider.kind,
        vaultId: vault.vaultId,
        fromMenu: true,
      })
      return null
    }),
    "menu.newLogin": menuOnly.ack(async (session, _, sender) => {
      await closeMenu(session, false, sender.activityId)
      await openPopup({ name: "add" })
    }),
  } satisfies Partial<Handlers<BackgroundApi>>
}
