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

/** An authenticator entry the helper offers codes for. */
export interface CodeEntry {
  username: string
  domain: string
}

/** The source of a code entry that comes from an authenticator key. */
export const TOTP_SOURCE = "totp"

export interface LoginKey {
  username: string
  site: string
  /** Only shared accounts need a service selector. Never send it to the native helper. */
  service?: { title: string; port: string }
}

export function loginId(
  username: string,
  site: string,
  service?: LoginKey["service"],
): string {
  return JSON.stringify(
    service ? [username, site, service.title, service.port] : [username, site],
  )
}

export function parseLoginId(id: string): LoginKey {
  let parsed: unknown
  try {
    parsed = JSON.parse(id)
  } catch {
    // Malformed IDs are rejected below.
  }
  if (Array.isArray(parsed)) {
    const [username, site, title, port] = parsed
    if (typeof username === "string" && typeof site === "string") {
      if (parsed.length === 2) return { username, site }
      if (
        parsed.length === 4 &&
        typeof title === "string" &&
        typeof port === "string"
      )
        return { username, site, service: { title, port } }
    }
  }
  throw new VaultError("Unknown login", "unknownLogin")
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

export interface ListedLogin {
  id: string
  /** Navigation can preserve all ports even when the helper cannot select a password. */
  serviceSites?: string[]
  entry: Entry
  service?: LoginKey["service"]
}

/**
 * Group only after site filtering. Repeated results (including equivalent domains)
 * keep the ordinary account ID. Never use the order of helper replies as identity.
 */
export function identifyLogins(
  entries: Entry[],
  onDuplicate?: (kept: Entry, other: Entry) => void,
): ListedLogin[] {
  const accounts = Map.groupBy(entries, (entry) =>
    loginId(entry.username, entry.site),
  )
  const result: ListedLogin[] = []
  for (const [account, group] of accounts) {
    const [first] = group
    if (!first) continue
    if (group.length === 1) {
      result.push({ entry: first, id: account })
      continue
    }

    const services = new Map<string, ListedLogin>()
    for (const entry of group) {
      const service = {
        title: entry.customTitle ?? "",
        port: passwordUrl(entry.sites[0])?.port ?? "",
      }
      const id = loginId(entry.username, entry.site, service)
      const previous = services.get(id)
      if (previous) onDuplicate?.(previous.entry, entry)
      else services.set(id, { service, id, entry })
    }
    if (services.size === 1) {
      result.push({ entry: first, id: account })
    } else if (group.some((entry) => entry.customTitle)) {
      result.push(...services.values())
    } else {
      // Apple can omit ports from its replies. Without titles none can be confirmed.
      const service = { title: "", port: "" }
      result.push({
        entry: first,
        serviceSites: group.flatMap((entry) => entry.sites),
        id: loginId(first.username, first.site, service),
        service,
      })
      for (const { entry } of services.values())
        if (entry !== first) onDuplicate?.(first, entry)
    }
  }
  return result
}

/**
 * The host macOS keeps a login under: it drops a leading `www.` from the one it is asked to save, so
 * a login saved on `www.example.com` is listed under `example.com` (macOS 27.0).
 */
export function storedHostOf(host: string): string {
  return host.toLowerCase().replace(/^www\./, "")
}

/** A login listed under the requested host takes precedence over one shared with it. */
function matchingLogins(
  entries: readonly Record<string, unknown>[],
  username: string,
  host: string,
  service?: LoginKey["service"],
) {
  const primary = []
  const shared = []
  for (const entry of entries) {
    if ((entry.USR ?? "") !== username) continue
    const sites: unknown[] =
      Array.isArray(entry.sites) && entry.sites.length
        ? entry.sites
        : [entry.URL]
    if (service) {
      if (!service.title || entry.customTitle !== service.title) continue
      const url = passwordUrl(sites[0])
      if (url?.hostname === host && url.port === service.port)
        primary.push(entry)
      continue
    }
    const index = sites.findIndex((site) => passwordHost(site) === host)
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
  service?: LoginKey["service"],
): string | null | undefined {
  const entries = entriesOf(reply)
  if (!entries.length && !service) return null
  const candidates = matchingLogins(
    entries,
    username,
    site.toLowerCase(),
    service,
  )
  // Host and username alone cannot confirm which service the helper returned.
  if (service) {
    const [match] = candidates
    return candidates.length === 1 &&
      typeof match?.PWD === "string" &&
      match.PWD
      ? match.PWD
      : undefined
  }
  if (!candidates.length) return undefined
  let password: string | null = null
  // A password read may literally contain the listing placeholder "Not Included".
  for (const { PWD } of candidates) {
    if (typeof PWD !== "string" || !PWD) continue
    if (password !== null && password !== PWD) return undefined
    password = PWD
  }
  return password
}
