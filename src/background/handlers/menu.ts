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
import { menuSessions } from "../overlays"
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
import { requireFiniteNumber, requireText } from "./validation"

export function menuHandlers(providers: Providers) {
  return {
    "menu.state": {
      allow: ["menu"],
      handle: async ({ token, part, alias }, sender) => {
        const session = await menuSessions.claim(sender, token)
        const page = await frameUrl(session.tabId, session.frameId)
        if (!page)
          throw new VaultError("The frame is not a web page", "notWebPage")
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
        return menuState(
          providers,
          session,
          page,
          part,
          alias,
          sender.activityId,
        )
      },
    },
    "menu.viewLogin": {
      allow: ["menu"],
      handle: async ({ token, vaultId, loginId }, sender) => {
        const session = await menuSessions.claim(sender, token)
        if (!session.newPassword)
          throw new VaultError("Not a new password menu", "invalidInput")
        const page = await frameUrl(session.tabId, session.frameId)
        if (!page) throw new VaultError("Missing page", "notWebPage")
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
        return null
      },
    },
    "menu.fill": {
      allow: ["menu"],
      handle: async ({ token, vaultId, loginId, confirmInsecure }, sender) => {
        const session = await menuSessions.claim(sender, token)
        if (session.kind === "code") {
          await fillCode(
            providers,
            session.tabId,
            session.frameId,
            requireText(vaultId, "vaultId"),
            requireText(loginId, "loginId"),
            session.token,
            sender.activityId,
          )
        } else {
          await fillLogin(
            providers,
            session.tabId,
            session.frameId,
            requireText(vaultId, "vaultId"),
            requireText(loginId, "loginId"),
            {
              allowInsecureHttp: confirmInsecure === true,
              parentId: sender.activityId,
            },
          )
        }
        await closeMenu(session, false, sender.activityId)
        return null
      },
    },
    "menu.rememberRule": {
      allow: ["menu"],
      handle: async ({ token, suggestion }, sender) => {
        const session = await menuSessions.claim(sender, token)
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
        return null
      },
    },
    "menu.registration": {
      allow: ["menu"],
      handle: async ({ token, action, started }, sender) => {
        const session = await menuSessions.claim(sender, token)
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
    },
    "menu.emailSettings": {
      allow: ["menu"],
      handle: async ({ token }, sender) => {
        const session = await menuSessions.claim(sender, token)
        if (session.signupField !== "email")
          throw new VaultError("No email field", "invalidInput")
        await closeMenu(session, false, sender.activityId)
        await browser.tabs.create({
          url: browser.runtime.getURL("/options.html#email"),
        })
        return null
      },
    },
    "menu.fillSuggestion": {
      allow: ["menu"],
      handle: async ({ token, preview, service }, sender) => {
        const session = await menuSessions.claim(sender, token)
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
    },
    "menu.regenerateSuggestion": {
      allow: ["menu"],
      handle: async ({ token }, sender) => {
        const session = await menuSessions.claim(sender, token)
        if (!session.newPassword)
          throw new VaultError("No suggestion is offered", "invalidInput")
        const page = await frameUrl(session.tabId, session.frameId)
        if (!page)
          throw new VaultError("The frame is not a web page", "notWebPage")
        return menuSuggestion(session, page, true)
      },
    },
    "menu.usePasskey": {
      allow: ["menu"],
      handle: async ({ token }, sender) => {
        const session = await menuSessions.claim(sender, token)
        if (!session.passkey)
          throw new VaultError("No passkey sign-in is offered", "invalidInput")
        await sendToFrame(session.tabId, session.frameId, {
          type: "usePasskey",
        })
        await closeMenu(session, false, sender.activityId)
        return null
      },
    },
    "menu.signPasskey": {
      allow: ["menu"],
      handle: async ({ token, vaultId, loginId, credentialId }, sender) => {
        const session = await menuSessions.claim(sender, token)
        if (!session.passkey || !session.passkeyRequest)
          throw new VaultError("No passkey sign-in is offered", "invalidInput")
        const page = await frameUrl(session.tabId, session.frameId)
        if (!page)
          throw new VaultError("The frame is not a web page", "notWebPage")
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
        return null
      },
    },
    "menu.resize": {
      allow: ["menu"],
      handle: async ({ token, height }, sender) => {
        const session = await menuSessions.claim(sender, token)
        await sendToFrame(session.tabId, session.frameId, {
          type: "menu.resize",
          token: session.token,
          height: requireFiniteNumber(height, "height"),
        })
        return null
      },
    },
    "menu.close": {
      allow: ["menu"],
      handle: async ({ token, focusField }, sender) => {
        await closeMenu(
          await menuSessions.claim(sender, token),
          focusField === true,
          sender.activityId,
        )
        return null
      },
    },
    "menu.focusField": {
      allow: ["menu"],
      handle: async ({ token }, sender) => {
        const session = await menuSessions.claim(sender, token)
        await sendToFrame(session.tabId, session.frameId, {
          type: "menu.focusField",
          token: session.token,
        }).catch(() => {})
        return null
      },
    },
    "menu.connect": {
      allow: ["menu"],
      handle: async ({ token, vaultId }, sender) => {
        await menuSessions.claim(sender, token)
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
      },
    },
    "menu.newLogin": {
      allow: ["menu"],
      handle: async ({ token }, sender) => {
        const session = await menuSessions.claim(sender, token)
        await closeMenu(session, false, sender.activityId)
        await openPopup({ name: "add" })
        return null
      },
    },
  } satisfies Partial<Handlers<BackgroundApi>>
}
