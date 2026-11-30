import { normalizeSiteInput } from "@/lib/site"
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

function targetUrlOf(host: string | undefined): string | null {
  if (!host) return null
  return normalizeSiteInput(host)?.href ?? null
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
      .then((vaults) => {
        const results: { content: string; description: string }[] = []
        const seenUrls = new Set<string>()
        for (const vault of vaults) {
          if (vault.status !== "ready") continue
          for (const login of vault.logins) {
            const url = targetUrlOf(login.host)
            if (!url || seenUrls.has(url)) continue
            seenUrls.add(url)
            results.push({
              content: url,
              description: formatOmniboxDescription({
                title: login.title,
                username: login.username,
                host: login.host ?? "",
                vaultLabel: vault.label,
              }),
            })
            if (results.length >= MAX_SUGGESTIONS) break
          }
          if (results.length >= MAX_SUGGESTIONS) break
        }
        suggest(results)
      })
      .catch(() => suggest([]))
  })

  browser.omnibox.onInputEntered.addListener((text, disposition) => {
    const trimmed = text.trim()
    if (!trimmed) return
    const directUrl = normalizeSiteInput(trimmed)?.href
    if (directUrl && /^https?:\/\//i.test(trimmed)) {
      void openOmniboxUrl(directUrl, disposition)
      return
    }
    void providers
      .search(trimmed)
      .then(async (vaults) => {
        for (const vault of vaults) {
          if (vault.status !== "ready") continue
          const first = vault.logins.find((login) => targetUrlOf(login.host))
          const url = first ? targetUrlOf(first.host) : null
          if (url) {
            await openOmniboxUrl(url, disposition)
            return
          }
        }
        if (directUrl) await openOmniboxUrl(directUrl, disposition)
      })
      .catch(() => {})
  })
}
