import type { Handlers } from "@/lib/messaging"
import type { BitwardenProvider } from "@/lib/providers/bitwarden/bitwarden-provider"
import { type Credential, VaultError } from "@/lib/providers/types"
import { checkPasswordBreach } from "@/lib/security-check"
import { updateSettings } from "@/lib/settings"
import {
  hostOfSavedUri,
  isHostName,
  isWebAddress,
  siteDomainOf,
} from "@/lib/site"
import { otpauthUriOf } from "@/lib/totp"
import type { BackgroundApi } from "../api"
import { copyText } from "../clipboard"
import type { HttpAuth } from "../http-auth"
import {
  MAX_COPIED_TEXT_LENGTH,
  MAX_FOLDER_ID_LENGTH,
  MAX_PASSWORD_LENGTH,
  MAX_SEARCH_LENGTH,
} from "../limits"
import { canEditLogin } from "../login-menu-items"
import type { PasskeyPrompt } from "../passkey-prompt"
import { beginChange } from "../password-change"
import { takeRequestedView } from "../popup-window"
import type { Providers } from "../providers"
import { recentFills } from "../recent-fills"
import { isPaused, pauseSite } from "../site-pause"
import { setPinned, setSiteRanking } from "../site-pins"
import { namedVault, namedVaultWith } from "./capabilities"
import { activePage, popupOnly } from "./request-context"
import {
  loginEdit,
  optionalText,
  requireBoolean,
  requireText,
  siteInput,
} from "./validation"

function folderOrNull(value: unknown): string | null {
  if (value === null) return null
  const id = requireText(value, "folderId", MAX_FOLDER_ID_LENGTH)
  if (!id) throw new VaultError("Invalid folderId", "invalidInput")
  return id
}

export function popupItemHandlers(
  providers: Providers,
  bitwarden?: BitwardenProvider,
  prompts?: { httpAuth?: HttpAuth; passkeyPrompt?: PasskeyPrompt },
) {
  /** A login's password, read for the popup's own views; it never goes into a page from here. */
  const popupCredential = async (
    vaultId: unknown,
    loginId: unknown,
  ): Promise<Credential> => {
    const vault = namedVault(providers, vaultId)
    return vault.provider.credential(
      vault.vaultId,
      requireText(loginId, "loginId"),
      null,
    )
  }

  /** Whether the page's listing offers the login. */
  const offeredOn = async (page: URL, vaultId: string, loginId: string) =>
    (await providers.loginsForPage(page)).some(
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
  ): Promise<{ page: URL; loginHost: string } | null> => {
    const { page } = await activePage()
    if (!page) return null
    const vault = namedVault(providers, vaultId)
    const id = requireText(loginId, "loginId")
    const usable = await providers.vaultsForPage(page)
    if (!usable.some((candidate) => candidate.id === vault.vaultId)) return null
    if (await offeredOn(page, vault.vaultId, id)) return null
    const details = await vault.provider.details(vault.vaultId, id, null)
    const loginHost = details.uris
      .filter(isWebAddress)
      .map(hostOfSavedUri)
      .find((host) => host !== null && isHostName(host))
    if (!loginHost) return null
    if (siteDomainOf(loginHost) === siteDomainOf(page.hostname)) return null
    return { page, loginHost }
  }

  return {
    "popup.state": {
      allow: popupOnly,
      handle: async (request) => {
        if (request?.statusOnly)
          return { page: null, vaults: await providers.loginsForPage(null) }
        const { page, tabId } = await activePage()
        const [vaults, paused] = await Promise.all([
          providers.loginsForPage(page),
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
    "popup.resume": {
      allow: popupOnly,
      handle: async ({ host }) => {
        const { page, tabId } = await activePage()
        if (!page || tabId === undefined || page.hostname !== host)
          throw new VaultError("The page changed", "pageChanged")
        await pauseSite(tabId, page.hostname, "resume")
        return null
      },
    },
    "popup.pin": {
      allow: popupOnly,
      handle: async ({ host, vaultId: vault, loginId: login, pinned }) => {
        const vaultId = requireText(vault, "vaultId")
        const loginId = requireText(login, "loginId")
        const { page } = await activePage()
        if (
          !page ||
          page.hostname !== host ||
          !(await offeredOn(page, vaultId, loginId))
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
    "options.rankLogins": {
      allow: ["options"],
      handle: async ({ enabled }) => {
        await setSiteRanking(requireBoolean(enabled, "enabled"))
        return null
      },
    },
    "options.rememberRecent": {
      allow: ["options"],
      handle: async ({ enabled }) => {
        await recentFills(
          requireBoolean(enabled, "enabled") ? "enable" : "disable",
        )
        return null
      },
    },
    "popup.recent": {
      allow: popupOnly,
      handle: async ({ action }) => {
        if (action !== "list" && action !== "clear")
          throw new VaultError("Invalid recent action", "invalidInput")
        const history = await recentFills(action)
        if (!history.entries.length)
          return { enabled: history.enabled, entries: [] }
        const ready = (await providers.vaults()).filter(
          (v) => v.status === "ready",
        )
        return {
          ...history,
          entries: history.entries.flatMap((item) => {
            const vault = ready.find((v) => v.id === item.vaultId)
            return vault ? [{ ...item, vault }] : []
          }),
        }
      },
    },
    "popup.takeView": {
      allow: popupOnly,
      handle: async () => {
        const requested = await takeRequestedView()
        if (requested?.name === "menuLogin") {
          const { tabId, page } = await activePage()
          const fallback = { name: "main", fresh: true } as const
          if (
            !page ||
            tabId !== requested.tabId ||
            page.origin !== requested.origin
          )
            return fallback
          // Only consult the selected vault. An unrelated helper may be locked or slow.
          const vaults = await providers.vaultsForPage(page)
          const vault = vaults.find((item) => item.id === requested.vaultId)
          if (vault?.status !== "ready" || vault.error) return fallback
          const logins = await providers
            .providerOf(vault.id)
            .logins(vault.id, page, { passive: true })
            .catch(() => [])
          const login = logins.find((item) => item.id === requested.loginId)
          if (!login) return fallback
          if (!requested.edit || !canEditLogin(vault, login))
            return { name: "detail", vault, login }
          return {
            name: vault.kind === "apple" ? "editCredentials" : "edit",
            vault,
            login,
          }
        }
        if (requested) return requested
        if (prompts?.passkeyPrompt?.active) return { name: "passkey" }
        if (prompts?.httpAuth?.active) return { name: "httpAuth" }
        const waiting = (await providers.vaults()).find(
          (vault) => vault.awaitingUser,
        )
        if (waiting) return { name: "connect", kind: waiting.kind }
        return { name: "main" }
      },
    },
    "popup.search": {
      allow: popupOnly,
      handle: ({ query, scope }) =>
        providers.search(
          requireText(query, "query", MAX_SEARCH_LENGTH),
          optionalText(scope, "scope"),
        ),
    },
    "popup.changePassword": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId, host }) => {
        const vault = namedVault(providers, vaultId)
        const id = requireText(loginId, "loginId")
        const details = await vault.provider.details(vault.vaultId, id, null)
        const matched = details.uris.some((uri) => hostOfSavedUri(uri) === host)
        if (!matched) throw new VaultError("The login changed", "pageChanged")
        await beginChange(vault.vaultId, id, requireText(host, "host"))
        return null
      },
    },
    "popup.compareSite": {
      allow: popupOnly,
      handle: async ({ host, username, entries }) => {
        const { page } = await activePage()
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
        const views = await providers.loginsForPage(page)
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
          const credential = await providers
            .providerOf(vaultId)
            .credential(vaultId, loginId, page)
          if (credential.username !== username) throw changed()
          if (!credential.password) return "missing" as const
          if (previous !== undefined && credential.password !== previous)
            return "different" as const
          previous = credential.password
        }
        return "same" as const
      },
    },
    "popup.clearClipboard": {
      allow: popupOnly,
      handle: async () => {
        await copyText("", false)
        return null
      },
    },
    "popup.copyPassword": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId }) => {
        const { password } = await popupCredential(vaultId, loginId)
        if (!password)
          throw new VaultError("The login has no password", "noPassword")
        await copyText(password, true)
        return null
      },
    },
    "popup.copyText": {
      allow: popupOnly,
      handle: async ({ text, secret }) => {
        await copyText(
          requireText(text, "text", MAX_COPIED_TEXT_LENGTH),
          secret === true,
        )
        return null
      },
    },
    "popup.details": {
      allow: popupOnly,
      handle: ({ vaultId, loginId }) => {
        const vault = namedVault(providers, vaultId)
        return vault.provider.details(
          vault.vaultId,
          requireText(loginId, "loginId"),
          null,
        )
      },
    },
    "popup.pageLink": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId }) => {
        const link = await pageLinkOf(vaultId, loginId)
        return link
          ? { pageHost: link.page.hostname, loginHost: link.loginHost }
          : null
      },
    },
    "popup.linkToPage": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId }) => {
        const link = await pageLinkOf(vaultId, loginId)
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
          if (await offeredOn(link.page, vault.vaultId, checkedId)) return null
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
    "popup.revealPassword": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId }) => {
        const { password } = await popupCredential(vaultId, loginId)
        return { password }
      },
    },
    "popup.oneTimeCode": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId }) => {
        const vault = namedVault(providers, vaultId)
        return vault.provider.oneTimeCode(
          vault.vaultId,
          requireText(loginId, "loginId"),
          null,
        )
      },
    },
    "popup.passwordHistory": {
      allow: popupOnly,
      handle: ({ vaultId, loginId }) => {
        const vault = namedVaultWith(
          providers,
          vaultId,
          "passwordHistory",
          () =>
            new VaultError("The vault keeps no password history", "notFound"),
        )
        return vault.provider.passwordHistory(
          vault.vaultId,
          requireText(loginId, "loginId"),
        )
      },
    },
    "popup.editable": {
      allow: popupOnly,
      handle: ({ vaultId, loginId }) => {
        const vault = namedVaultWith(providers, vaultId, "editable")
        return vault.provider.editable(
          vault.vaultId,
          requireText(loginId, "loginId"),
        )
      },
    },
    "popup.editLogin": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId, change }) => {
        const vault = namedVaultWith(providers, vaultId, "edit")
        await vault.provider.edit(
          vault.vaultId,
          requireText(loginId, "loginId"),
          loginEdit(change),
        )
        return null
      },
    },
    "popup.updatePassword": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId, password, username }) => {
        const vault = namedVault(providers, vaultId)
        const checkedId = requireText(loginId, "loginId")
        const checkedPassword = requireText(
          password,
          "password",
          MAX_PASSWORD_LENGTH,
        )
        if (!checkedPassword)
          throw new VaultError("Password cannot be empty", "invalidInput")
        const details = await vault.provider.details(
          vault.vaultId,
          checkedId,
          null,
        )
        const siteUrl = details.uris
          .map((uri) => siteInput(uri))
          .find((url): url is URL => url !== null)
        if (!siteUrl) throw new VaultError("Not a web address", "invalidSite")
        const newUsername = optionalText(username, "username")?.trim()
        const updatedId = await vault.provider.update(
          vault.vaultId,
          checkedId,
          {
            url: siteUrl,
            username: newUsername || details.username,
            password: checkedPassword,
          },
        )
        return { loginId: updatedId }
      },
    },
    "popup.setUpLoginCode": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId, key }) => {
        const vault = namedVaultWith(providers, vaultId, "setUpCode")
        const checkedId = requireText(loginId, "loginId")
        const details = await vault.provider.details(
          vault.vaultId,
          checkedId,
          null,
        )
        const siteUrl = details.uris
          .map((uri) => siteInput(uri))
          .find((url): url is URL => url !== null)
        if (!siteUrl) throw new VaultError("Not a web address", "invalidSite")
        const keyUri = otpauthUriOf(requireText(key, "key"), {
          issuer: siteUrl.hostname,
          account: details.username,
        })
        if (!keyUri)
          throw new VaultError(
            "The authenticator key cannot be read",
            "invalidCodeKey",
          )
        await vault.provider.setUpCode(
          vault.vaultId,
          checkedId,
          siteUrl,
          keyUri,
        )
        return null
      },
    },
    "popup.removePasskey": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId, credentialId }) => {
        const vault = namedVaultWith(providers, vaultId, "removePasskey")
        await vault.provider.removePasskey(
          vault.vaultId,
          requireText(loginId, "loginId"),
          requireText(credentialId, "credentialId"),
        )
        return null
      },
    },
    "popup.syncConflict": {
      allow: popupOnly,
      handle: async ({
        sourceVaultId,
        sourceLoginId,
        targetVaultId,
        targetLoginId,
      }) => {
        const source = namedVault(providers, sourceVaultId)
        const target = namedVault(providers, targetVaultId)
        const checkedSourceId = requireText(sourceLoginId, "sourceLoginId")
        const checkedTargetId = requireText(targetLoginId, "targetLoginId")
        const sameLogin =
          source.vaultId === target.vaultId &&
          checkedSourceId === checkedTargetId
        if (sameLogin)
          throw new VaultError("Choose two different logins", "invalidInput")
        const credential = await source.provider.credential(
          source.vaultId,
          checkedSourceId,
          null,
        )
        if (!credential.password)
          throw new VaultError("The login has no password", "noPassword")
        const targetDetails = await target.provider.details(
          target.vaultId,
          checkedTargetId,
          null,
        )
        const targetUrl =
          targetDetails.uris
            .map((uri) => siteInput(uri))
            .find((url): url is URL => url !== null) ??
          new URL("https://localhost/")
        await target.provider.update(target.vaultId, checkedTargetId, {
          url: targetUrl,
          username: targetDetails.username || credential.username,
          password: credential.password,
        })
        return null
      },
    },
    "popup.folders": {
      allow: popupOnly,
      handle: async ({ vaultId }) => {
        const vault = namedVault(providers, vaultId)
        return vault.provider.folders
          ? vault.provider.folders(vault.vaultId)
          : []
      },
    },
    "popup.groups": {
      allow: popupOnly,
      handle: async ({ vaultId }) => {
        const vault = namedVault(providers, vaultId)
        return vault.provider.groups
          ? vault.provider.groups(vault.vaultId)
          : { organizations: [], folders: [], collections: [] }
      },
    },
    "popup.createFolder": {
      allow: popupOnly,
      handle: ({ vaultId, name }) => {
        const vault = namedVaultWith(providers, vaultId, "createFolder")
        return vault.provider.createFolder(
          vault.vaultId,
          requireText(name, "name"),
        )
      },
    },
    "popup.renameFolder": {
      allow: popupOnly,
      handle: async ({ vaultId, folderId, name }) => {
        const vault = namedVaultWith(providers, vaultId, "renameFolder")
        await vault.provider.renameFolder(
          vault.vaultId,
          requireText(folderId, "folderId"),
          requireText(name, "name"),
        )
        return null
      },
    },
    "popup.deleteFolder": {
      allow: popupOnly,
      handle: async ({ vaultId, folderId }) => {
        const vault = namedVaultWith(providers, vaultId, "deleteFolder")
        await vault.provider.deleteFolder(
          vault.vaultId,
          requireText(folderId, "folderId"),
        )
        return null
      },
    },
    "popup.cloneItem": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId }) => {
        const vault = namedVaultWith(providers, vaultId, "clone")
        await vault.provider.clone(vault.vaultId, requireText(itemId, "itemId"))
        return null
      },
    },
    "popup.archiveItem": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId }) => {
        const vault = namedVaultWith(providers, vaultId, "archive")
        await vault.provider.archive(
          vault.vaultId,
          requireText(itemId, "itemId"),
        )
        return null
      },
    },
    "popup.unarchiveItem": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId }) => {
        const vault = namedVaultWith(providers, vaultId, "unarchive")
        await vault.provider.unarchive(
          vault.vaultId,
          requireText(itemId, "itemId"),
        )
        return null
      },
    },
    "popup.passReprompt": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId, password }) => {
        const vault = namedVaultWith(providers, vaultId, "passReprompt")
        await vault.provider.passReprompt(
          vault.vaultId,
          requireText(itemId, "itemId"),
          requireText(password, "password"),
        )
        return null
      },
    },
    "popup.restoreItem": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId }) => {
        const vault = namedVaultWith(providers, vaultId, "restore")
        await vault.provider.restore(
          vault.vaultId,
          requireText(itemId, "itemId"),
        )
        return null
      },
    },
    "popup.purgeItem": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId }) => {
        const vault = namedVaultWith(providers, vaultId, "purge")
        await vault.provider.purge(vault.vaultId, requireText(itemId, "itemId"))
        return null
      },
    },
    "popup.addToCollection": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId, collectionId }) => {
        const vault = namedVaultWith(providers, vaultId, "addToCollection")
        await vault.provider.addToCollection(
          vault.vaultId,
          requireText(itemId, "itemId"),
          requireText(collectionId, "collectionId"),
        )
        return null
      },
    },
    "popup.removeFromCollection": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId, collectionId }) => {
        const vault = namedVaultWith(providers, vaultId, "removeFromCollection")
        await vault.provider.removeFromCollection(
          vault.vaultId,
          requireText(itemId, "itemId"),
          requireText(collectionId, "collectionId"),
        )
        return null
      },
    },
    "popup.moveToFolder": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId, fromFolderId, folderId }) => {
        const vault = namedVaultWith(providers, vaultId, "moveToFolder")
        await vault.provider.moveToFolder(
          vault.vaultId,
          requireText(itemId, "itemId"),
          folderOrNull(fromFolderId),
          folderOrNull(folderId),
        )
        return null
      },
    },
    "popup.setFavorite": {
      allow: popupOnly,
      handle: async ({ vaultId, itemId, favorite }) => {
        const vault = namedVaultWith(providers, vaultId, "setFavorite")
        await vault.provider.setFavorite(
          vault.vaultId,
          requireText(itemId, "itemId"),
          requireBoolean(favorite, "favorite"),
        )
        return null
      },
    },
    "popup.removeLogin": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId }) => {
        const vault = namedVaultWith(providers, vaultId, "remove")
        await vault.provider.remove(
          vault.vaultId,
          requireText(loginId, "loginId"),
        )
        return null
      },
    },
    "popup.allItems": {
      allow: popupOnly,
      handle: () => providers.allItems(),
    },
    "popup.lock": {
      allow: popupOnly,
      handle: async ({ vaultId }) => {
        const vault = namedVault(providers, vaultId)
        await vault.provider.lock(vault.vaultId)
        return null
      },
    },
    "popup.lockAll": {
      allow: popupOnly,
      handle: async () => {
        await providers.lockAll()
        return null
      },
    },
    "popup.syncAll": {
      allow: popupOnly,
      handle: async () => {
        if (bitwarden) await bitwarden.syncAll()
        return null
      },
    },
    "popup.securityAudit": {
      allow: popupOnly,
      handle: async () =>
        bitwarden
          ? bitwarden.securityAudit()
          : {
              weak: [],
              reused: [],
              insecureHttp: [],
              conflicts: [],
              totalChecked: 0,
            },
    },
    "popup.checkBreach": {
      allow: popupOnly,
      handle: async ({ vaultId, loginId, password: known }) => {
        const password =
          known === undefined
            ? (await popupCredential(vaultId, loginId)).password
            : requireText(known, "password", MAX_PASSWORD_LENGTH)
        if (!password)
          throw new VaultError("The login has no password", "noPassword")
        return { count: await checkPasswordBreach(password) }
      },
    },
  } satisfies Partial<Handlers<BackgroundApi>>
}
