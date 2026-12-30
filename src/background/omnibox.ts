import type { LoginSummary } from "@/lib/providers/types"
import { normalizeSiteInput, savedWebUrl } from "@/lib/site"
import type { VaultView } from "./api"
import type { Providers } from "./providers"

const MAX_SUGGESTIONS = 6

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;")
}

/** Formats an omnibox suggestion description with safe XML markup. */
export function formatOmniboxDescription(entry: {
  title: string
  username: string
  host: string
  vaultLabel: string
}): string {
  const title = escapeXml(entry.title || entry.host)
  const meta = [entry.username, entry.host, entry.vaultLabel]
    .filter(Boolean)
    .map(escapeXml)
    .join(" · ")
  return meta ? `<match>${title}</match> <dim>— ${meta}</dim>` : title
}

interface Suggestion {
  content: string
  description: string
}

/** Keep the original vault order within each group, with the requested host and port first. */
function* openableLogins(vaults: readonly VaultView[], requested?: URL | null) {
  const others: { url: URL; login: LoginSummary; vault: VaultView }[] = []
  for (const vault of vaults) {
    if (vault.status !== "ready") continue
    for (const login of vault.logins) {
      for (const address of login.openUrls ?? [login.host]) {
        const url = savedWebUrl(address)
        if (!url) continue
        const result = { url, login, vault }
        if (!requested?.port || url.host === requested.host) yield result
        else others.push(result)
      }
    }
  }
  yield* others
}

function suggestionsFor(
  vaults: readonly VaultView[],
  query: string,
): Suggestion[] {
  const results: Suggestion[] = []
  const seenUrls = new Set<string>()
  for (const { url, login, vault } of openableLogins(
    vaults,
    normalizeSiteInput(query),
  )) {
    if (seenUrls.has(url.href)) continue
    seenUrls.add(url.href)
    results.push({
      content: url.href,
      description: formatOmniboxDescription({
        title: login.title,
        username: login.username,
        host: url.host,
        vaultLabel: vault.label,
      }),
    })
    if (results.length >= MAX_SUGGESTIONS) break
  }
  return results
}

/** Opens the chosen URL according to the browser omnibox disposition. */
async function openOmniboxUrl(url: string, disposition: string): Promise<void> {
  if (disposition === "newForegroundTab") {
    await browser.tabs.create({ url, active: true })
    return
  }
  if (disposition === "newBackgroundTab") {
    await browser.tabs.create({ url, active: false })
    return
  }
  const [active] = await browser.tabs.query({
    active: true,
    currentWindow: true,
  })
  if (active?.id !== undefined) {
    await browser.tabs.update(active.id, { url })
    return
  }
  await browser.tabs.create({ url, active: true })
}

/** Wires Chrome's `kw` omnibox keyword to search unlocked vaults and open matching sites directly. */
export function watchOmnibox(providers: Providers): void {
  if (!browser.omnibox) return

  browser.omnibox.setDefaultSuggestion({
    description: "Search Keyward vaults — press Enter to open a matching site",
  })

  browser.omnibox.onInputChanged.addListener((text, suggest) => {
    const query = text.trim()
    if (!query) {
      suggest([])
      return
    }
    void providers
      .search(query)
      .then((vaults) => suggest(suggestionsFor(vaults, query)))
      .catch(() => suggest([]))
  })

  browser.omnibox.onInputEntered.addListener((text, disposition) => {
    const trimmed = text.trim()
    if (!trimmed) return
    const direct = normalizeSiteInput(trimmed)
    if (direct && /^https?:\/\//i.test(trimmed)) {
      void openOmniboxUrl(direct.href, disposition)
      return
    }
    void providers
      .search(trimmed)
      .then(async (vaults) => {
        const first = openableLogins(vaults, direct).next().value?.url
        const url =
          direct?.port && first?.host !== direct.host
            ? direct
            : (first ?? direct)
        if (url) await openOmniboxUrl(url.href, disposition)
      })
      .catch(() => {})
  })
}
