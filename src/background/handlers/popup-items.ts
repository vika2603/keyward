import type { Handlers } from "@/lib/messaging"
import { VaultError } from "@/lib/providers/types"
import type { BackgroundApi } from "../api"
import { copyText } from "../clipboard"
import type { HttpAuth } from "../http-auth"
import { MAX_COPIED_TEXT_LENGTH, MAX_SEARCH_LENGTH } from "../limits"
import { canEditLogin } from "../login-menu-items"
import { VaultQueries } from "../match-trace"
import type { PasskeyPrompt } from "../passkey-prompt"
import { takeRequestedView } from "../popup-window"
import type { Providers } from "../providers"
import { recentFills } from "../recent-fills"
import { refreshFrames } from "../storage-access"
import { configureToolbar } from "../toolbar-mode"
import { namedVault } from "./capabilities"
import { popupLoginHandlers } from "./popup-logins"
import { popupOrganizationHandlers } from "./popup-organization"
import { popupSiteHandlers } from "./popup-site"
import { activePage } from "./request-context"
import { optionsOnly, popupOnly } from "./senders"
import { optionalText, requireBoolean, requireText } from "./validation"

/** Assemble popup handlers alongside navigation, search, and vault-wide actions. */
export function popupItemHandlers(
  providers: Providers,
  prompts?: { httpAuth?: HttpAuth; passkeyPrompt?: PasskeyPrompt },
) {
  return {
    ...popupSiteHandlers(providers),
    ...popupLoginHandlers(providers),
    ...popupOrganizationHandlers(providers),
    "options.rememberRecent": optionsOnly.ack(({ enabled }) =>
      recentFills(requireBoolean(enabled, "enabled") ? "enable" : "disable"),
    ),
    "popup.recent": popupOnly(async ({ action }) => {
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
    }),
    "options.toolbarMode": optionsOnly.ack(async ({ mode }) => {
      if (mode !== "popup" && mode !== "sidePanel")
        throw new VaultError("Unknown toolbar mode", "invalidInput")
      await configureToolbar(mode)
      void refreshFrames().catch(() => {})
    }),
    "popup.takeView": popupOnly(async (_, sender) => {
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
        const logins = await new VaultQueries(sender.activityId)
          .lookup(providers.providerOf(vault.id), vault.id, page, {
            passive: true,
          })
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
    }),
    "popup.search": popupOnly(({ query, scope }, sender) => {
      const text = requireText(query, "query", MAX_SEARCH_LENGTH)
      const selected = optionalText(scope, "scope")
      return sender.activityId !== undefined
        ? providers.search(text, selected, sender.activityId)
        : providers.search(text, selected)
    }),
    "popup.clearClipboard": popupOnly.ack((_, sender) =>
      copyText("", false, sender.activityId),
    ),
    "popup.copyText": popupOnly.ack(({ text, secret }, sender) =>
      copyText(
        requireText(text, "text", MAX_COPIED_TEXT_LENGTH),
        secret === true,
        sender.activityId,
      ),
    ),
    "popup.allItems": popupOnly((_, sender) =>
      providers.allItems(sender.activityId),
    ),
    "popup.lock": popupOnly.ack(async ({ vaultId }, sender) => {
      const vault = namedVault(providers, vaultId)
      await vault.provider.lock(vault.vaultId, sender.activityId)
    }),
    "popup.lockAll": popupOnly.ack((_, sender) =>
      providers.lockAll(sender.activityId),
    ),
    "popup.syncAll": popupOnly.ack((_request, sender) =>
      providers.syncAll(sender.activityId),
    ),
    "popup.securityAudit": popupOnly((_, sender) =>
      providers.securityAudit(sender.activityId),
    ),
  } satisfies Partial<Handlers<BackgroundApi>>
}
