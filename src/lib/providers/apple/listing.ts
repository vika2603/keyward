import { hostOfSavedUri, isWebUrl, parseUrl, withScheme } from "@/lib/site"
import { VaultError } from "../types"
import { entriesOf } from "./protocol-replies"

/** A listed login. */
export interface Entry {
  username: string
  /** The site the login is listed under. */
  site: string
  /** Every site the login is saved for. */
  sites: string[]
  customTitle?: string
}

/** Extra evidence needed when the helper lists several logins for one account. */
export interface LoginChoice {
  port: string
  title: string
  uniquePort: boolean
  uniqueTitle: boolean
}

export interface ListedLogin extends Entry {
  id: string
  choice?: LoginChoice
}

/** An authenticator entry the helper offers codes for. */
export interface CodeEntry {
  username: string
  domain: string
}

/** The source of a code entry that comes from an authenticator key. */
export const TOTP_SOURCE = "totp"

/** The original ID stays valid for accounts with just one service. */
export function loginId(username: string, site: string): string {
  return JSON.stringify([username, site])
}

export function parseLoginId(id: string): {
  username: string
  site: string
  qualified: boolean
} {
  let parsed: unknown = null
  try {
    parsed = JSON.parse(id)
  } catch {
    // Not one of the IDs `loginId` makes; reported as an unknown login below.
  }
  if (
    !Array.isArray(parsed) ||
    typeof parsed[0] !== "string" ||
    typeof parsed[1] !== "string"
  ) {
    throw new VaultError("Unknown login", "unknownLogin")
  }
  const qualified =
    parsed.length === 4 &&
    typeof parsed[2] === "string" &&
    typeof parsed[3] === "string"
  if (parsed.length !== 2 && !qualified)
    throw new VaultError("Unknown login", "unknownLogin")
  return { username: parsed[0], site: parsed[1], qualified }
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : ""
}

/** A listed login entry; the host it was listed for stands in for sites the entry leaves out. */
export function entryOf(entry: Record<string, unknown>, host: string): Entry {
  const sites = Array.isArray(entry.sites) ? entry.sites.map(String) : []
  return {
    username: textOf(entry.USR),
    site: passwordHost(sites[0]) ?? sites[0] ?? host,
    sites: sites.length ? sites : [host],
    customTitle: textOf(entry.customTitle) || undefined,
  }
}

/** An entry of a code listing; one without a domain belongs to the page it was listed for. */
export function codeEntryOf(
  entry: Record<string, unknown>,
  host: string,
): CodeEntry {
  return {
    username: textOf(entry.username),
    domain: textOf(entry.domain) || host,
  }
}

/**
 * Whether an authenticator entry belongs to the login with this username and site. An entry's
 * domain is the website its login is saved with, port included, while the login listing leaves
 * the port out: a login listed under `nas.example.com` has codes under `nas.example.com:8443`
 * (macOS 27.0). A login on a subdomain or parent domain is another login, even under the same
 * username.
 */
export function isCodeFor(
  entry: CodeEntry,
  username: string,
  site: string,
): boolean {
  if (entry.username !== username) return false
  return (
    entry.domain === site || hostOfSavedUri(entry.domain) === site.toLowerCase()
  )
}

/**
 * The authenticator entry of the login with this username and site; an entry whose domain is the
 * site exactly comes before one that differs by its port. The helper names an entry only by its
 * username and domain, so when several remain none is taken, since the wrong one gives another
 * login's code.
 */
export function codeEntryFor(
  entries: readonly CodeEntry[],
  username: string,
  site: string,
): CodeEntry {
  const candidates = entries.filter((entry) => isCodeFor(entry, username, site))
  const exact = candidates.filter((entry) => entry.domain === site)
  const [match, ...others] = exact.length ? exact : candidates
  if (!match) throw new VaultError("The login has no one-time code", "noCode")
  if (others.length) {
    throw new VaultError(
      "Several one-time codes may be the login's",
      "apple.ambiguousCode",
    )
  }
  return match
}

/** A password reply can name a saved website by its host or by its web address. */
function passwordUrl(address: unknown): URL | null {
  if (typeof address !== "string" || !address.trim()) return null
  const url = parseUrl(withScheme(address.trim(), "https"))
  if (!url || !isWebUrl(url.href) || url.username || url.password) return null
  return url
}

export function passwordHost(address: unknown): string | null {
  return passwordUrl(address)?.hostname ?? null
}

function listedPort(entry: Entry): string {
  return passwordUrl(entry.sites[0])?.port ?? ""
}

/** Preserve old IDs for unique accounts. Repeated listings of the same service share one ID. */
export function distinctLogins(
  entries: readonly Entry[],
  onDuplicate?: (first: Entry, next: Entry) => void,
): ListedLogin[] {
  const accounts = Map.groupBy(entries, (entry) =>
    loginId(entry.username, entry.site),
  )
  const logins: ListedLogin[] = []
  for (const [account, group] of accounts) {
    const first = group[0]
    if (!first) continue
    if (group.length === 1) {
      logins.push({ ...first, id: account })
      continue
    }
    const { username, site } = first
    const services = new Map<string, Entry>()
    for (const entry of group) {
      const id = JSON.stringify([
        username,
        site,
        listedPort(entry),
        entry.customTitle ?? "",
      ])
      const previous = services.get(id)
      if (previous) onDuplicate?.(previous, entry)
      else services.set(id, entry)
    }
    if (services.size === 1) {
      logins.push({ ...first, id: account })
      continue
    }
    // The helper can omit ports. Without any titles keep one unresolved row.
    const siblings = [...services.values()]
    if (siblings.every((entry) => !entry.customTitle)) {
      for (const other of siblings.slice(1)) onDuplicate?.(first, other)
      logins.push({
        ...first,
        sites: [site, ...first.sites.slice(1)],
        id: JSON.stringify([username, site, "", ""]),
        choice: { port: "", title: "", uniquePort: false, uniqueTitle: false },
      })
      continue
    }
    const ports = Map.groupBy(siblings, listedPort)
    const titles = Map.groupBy(siblings, (entry) => entry.customTitle ?? "")
    for (const [id, entry] of services) {
      const port = listedPort(entry)
      const title = entry.customTitle ?? ""
      logins.push({
        ...entry,
        id,
        choice: {
          port,
          title,
          uniquePort: ports.get(port)?.length === 1,
          uniqueTitle: titles.get(title)?.length === 1,
        },
      })
    }
  }
  return logins
}

/**
 * The host macOS keeps a login under: it drops a leading `www.` from the one it is asked to save, so
 * a login saved on `www.example.com` is listed under `example.com` (macOS 27.0).
 */
export function storedHostOf(host: string): string {
  return host.toLowerCase().replace(/^www\./, "")
}

/** A partial read must identify the chosen service even if it returns a single password. */
function matchesChoice(
  choice: LoginChoice,
  address: unknown,
  customTitle: unknown,
) {
  const port = passwordUrl(address)?.port ?? ""
  const title = textOf(customTitle)
  if (choice.port && port && port !== choice.port) return false
  if (choice.title && title && title !== choice.title) return false
  const samePort = Boolean(port) && port === choice.port
  const sameTitle = Boolean(title) && title === choice.title
  return (
    (samePort && choice.uniquePort) ||
    (sameTitle && choice.uniqueTitle) ||
    (samePort && sameTitle)
  )
}

/** A login listed under the requested host takes precedence over one shared with it. */
function matchingLogins(
  entries: readonly Record<string, unknown>[],
  username: string,
  host: string,
  choice?: LoginChoice,
) {
  const primary = []
  const shared = []
  for (const entry of entries) {
    if ((entry.USR ?? "") !== username) continue
    const sites: unknown[] =
      Array.isArray(entry.sites) && entry.sites.length
        ? entry.sites
        : [entry.URL]
    const index = sites.findIndex((site) => passwordHost(site) === host)
    if (
      choice &&
      (index !== 0 || !matchesChoice(choice, sites[0], entry.customTitle))
    )
      continue
    if (index === 0) primary.push(entry)
    if (index > 0) shared.push(entry)
  }
  return primary.length ? primary : shared
}

/** A unique password, null if none was returned, or undefined for a mismatched or ambiguous reply. */
export function passwordIn(
  reply: Record<string, unknown>,
  username: string,
  site: string,
  choice?: LoginChoice,
): string | null | undefined {
  const entries = entriesOf(reply)
  if (!entries.length && !choice) return null
  const candidates = matchingLogins(
    entries,
    username,
    site.toLowerCase(),
    choice,
  )
  if (!candidates.length || (choice && candidates.length !== 1))
    return undefined
  let password: string | null = null
  // A password read may literally contain the listing placeholder "Not Included".
  for (const { PWD } of candidates) {
    if (typeof PWD !== "string" || !PWD) continue
    if (password !== null && password !== PWD) return undefined
    password = PWD
  }
  return password
}
