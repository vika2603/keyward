import { isLoginMethod, type MethodHint } from "@/lib/login-method"
import type { Handlers, Sender } from "@/lib/messaging"
import { VaultError } from "@/lib/providers/types"
import { updateSettings } from "@/lib/settings"
import {
  hostOfSavedUri,
  isHostName,
  isWebAddress,
  siteDomainOf,
} from "@/lib/site"
import { parentArg } from "@/lib/trace-method"
import type { BackgroundApi } from "../api"
import { clearLoginChoices, loginHint, setLoginHint } from "../login-method"
import { clearPopupSearch } from "../popup-session"
import type { Providers } from "../providers"
import { isPaused, pauseSite } from "../site-pause"
import { setPinned, setSiteRanking } from "../site-pins"
import { refreshFrames } from "../storage-access"
import { VaultSteps } from "../vault-step"
import { namedVault } from "./capabilities"
import { activePage, popupOnly } from "./request-context"
import { requireBoolean, requireText } from "./validation"

/** Current page, its matching logins, and the site rules that affect them. */
export function popupSiteHandlers(providers: Providers) {
  /** Whether the page's listing offers the login. */
  const offeredOn = async (
    page: URL,
    vaultId: string,
    loginId: string,
    parentId?: number,
  ) =>
    (await providers.loginsForPage(page, undefined, parentId)).some(
      (view) =>
        view.id === vaultId &&
        view.logins.some((login) => login.id === loginId),
    )

  /**
   * The active page and the login's own host, when the page does not offer the login yet and the
   * two are different sites, which an equivalent domain group can join. The page's site rules
   * must let it use the login's vault, as no group makes it offer a login of another.
   */
  const pageLinkOf = async (
    vaultId: unknown,
    loginId: unknown,
    sender: Sender,
  ): Promise<{ page: URL; loginHost: string } | null> => {
    const { page } = await activePage(sender)
    if (!page) return null
    const vault = namedVault(providers, vaultId)
    const id = requireText(loginId, "loginId")
    const usable = await providers.vaultsForPage(page)
    if (!usable.some((candidate) => candidate.id === vault.vaultId)) return null
    if (await offeredOn(page, vault.vaultId, id, sender.activityId)) return null
    const details = await vault.provider.details(
      vault.vaultId,
      id,
      null,
      ...parentArg(sender.activityId),
    )
    const loginHost = details.uris
      .filter(isWebAddress)
      .map(hostOfSavedUri)
      .find((host) => host !== null && isHostName(host))
    if (!loginHost) return null
    if (siteDomainOf(loginHost) === siteDomainOf(page.hostname)) return null
    return { page, loginHost }
  }

  return {
    "popup.loginHint": {
      allow: popupOnly,
      handle: async ({ origin, choice }, sender) => {
        const { page } = await activePage(sender)
        if (!page || origin !== page.origin)
          throw new VaultError("Page changed", "pageChanged")
        if (choice === undefined) return loginHint(origin)
        if (choice !== "off" && choice !== "clear" && !isLoginMethod(choice))
          throw new VaultError("Invalid login method", "invalidInput")
        let hint: MethodHint | null = null
        if (choice === "off") hint = "off"
        else if (choice !== "clear") hint = { method: choice, pinned: true }
        await setLoginHint(origin, hint)
        await refreshFrames()
        return hint
      },
    },
    "popup.state": {
      allow: popupOnly,
      handle: async (request, sender) => {
        if (request && "statusOnly" in request)
          return { page: null, vaults: await providers.loginsForPage(null) }
        const { page, tabId } = await activePage(sender)
        const pageOnly = request !== null && "pageOnly" in request
        const [vaults, paused] = await Promise.all([
          pageOnly
            ? []
            : providers.loginsForPage(
                page,
                request && "deferCodes" in request
                  ? {
                      withoutCodes: true,
                      ...(sender.panelWindowId !== undefined && {
                        passive: true,
                      }),
                    }
                  : undefined,
                sender.activityId,
              ),
          page && tabId !== undefined && isPaused(tabId, page.hostname),
        ])
        return {
          page: page
            ? {
                url: page.href,
                host: page.hostname,
                ...(paused ? { paused: true } : {}),
              }
            : null,
          vaults,
        }
      },
    },
    "popup.clearSearch": {
      allow: popupOnly,
      handle: async ({ searchId }) => {
        await clearPopupSearch(requireText(searchId, "searchId", 36))
        return null
      },
    },
    "popup.resume": {
      allow: popupOnly,
      handle: async ({ host }, sender) => {
        const { page, tabId } = await activePage(sender)
        if (!page || tabId === undefined || page.hostname !== host)
          throw new VaultError("The page changed", "pageChanged")
        await pauseSite(tabId, page.hostname, "resume")
        return null
      },
    },
    "popup.pin": {
      allow: popupOnly,
      handle: async (
        { host, vaultId: vault, loginId: login, pinned },
        sender,
      ) => {
        const vaultId = requireText(vault, "vaultId")
        const loginId = requireText(login, "loginId")
        const { page } = await activePage(sender)
        if (
          !page ||
          page.hostname !== host ||
          !(await offeredOn(page, vaultId, loginId, sender.activityId))
        )
          throw new VaultError("The page changed", "pageChanged")
        await setPinned(
          host,
          vaultId,
          loginId,
          requireBoolean(pinned, "pinned"),
        )
        return null
      },
    },
    "options.clearLoginChoices": {
      allow: ["options"],
      handle: async () => {
        await clearLoginChoices()
        await refreshFrames()
        return null
      },
    },
    "options.rankLogins": {
      allow: ["options"],
      handle: async ({ enabled }) => {
        await setSiteRanking(requireBoolean(enabled, "enabled"))
        return null
      },
    },
    "popup.compareSite": {
      allow: popupOnly,
      handle: async ({ host, username, entries }, sender) => {
        const { page } = await activePage(sender)
        const changed = () => new VaultError("Account changed", "pageChanged")
        if (
          !page ||
          page.hostname !== host ||
          !username ||
          !Array.isArray(entries) ||
          entries.length < 2 ||
          entries.length > 20
        )
          throw changed()
        const views = await providers.loginsForPage(
          page,
          undefined,
          sender.activityId,
        )
        const vaults = new Set<string>()
        for (const entry of entries) {
          const vault = views.find(
            (view) => view.id === entry.vaultId && view.status === "ready",
          )
          if (
            !vault ||
            vaults.has(vault.id) ||
            !vault.logins.some(
              (login) =>
                login.id === entry.loginId && login.username === username,
            )
          )
            throw changed()
          vaults.add(vault.id)
        }
        let previous: string | undefined
        for (const { vaultId, loginId } of entries) {
          const credential = await new VaultSteps(
            providers.providerOf(vaultId),
            vaultId,
            sender.activityId,
          ).readCredential(loginId, page)
          if (credential.username !== username) throw changed()
          if (!credential.password) return "missing" as const
          if (previous !== undefined && credential.password !== previous)
            return "different" as const
          previous = credential.password
        }
        return "same" as const
      },
    },
    "popup.pageLink": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId }, sender) => {
        const link = await pageLinkOf(vaultId, loginId, sender)
        return link
          ? { pageHost: link.page.hostname, loginHost: link.loginHost }
          : null
      },
    },
    "popup.linkToPage": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId, pageHost }, sender) => {
        const link = await pageLinkOf(vaultId, loginId, sender)
        if (pageHost !== undefined && link?.page.hostname !== pageHost)
          throw new VaultError("The page changed", "pageChanged")
        if (!link) return null
        const pair = [
          siteDomainOf(link.page.hostname),
          siteDomainOf(link.loginHost),
        ]
        const samePair = (group: string[]) =>
          group.length === pair.length &&
          group.every((host, index) => host === pair[index])
        const ineffective = new VaultError(
          "The login does not match the page however the sites share logins",
          "linkIneffective",
        )
        await updateSettings(({ equivalentDomains }) => {
          if (equivalentDomains.some(samePair)) throw ineffective
          return { equivalentDomains: [...equivalentDomains, pair] }
        })
        // A full-address match may still exclude the login. Roll back just this
        // pair on any failure, preserving edits made while the vault was queried.
        try {
          const checkedId = requireText(loginId, "loginId")
          const vault = namedVault(providers, vaultId)
          if (
            await offeredOn(
              link.page,
              vault.vaultId,
              checkedId,
              sender.activityId,
            )
          )
            return null
          throw ineffective
        } catch (error) {
          await updateSettings(({ equivalentDomains }) => ({
            equivalentDomains: equivalentDomains.filter(
              (group) => !samePair(group),
            ),
          }))
          throw error
        }
      },
    },
  } satisfies Partial<Handlers<BackgroundApi>>
}
