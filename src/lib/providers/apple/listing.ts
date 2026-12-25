import { hostOfSavedUri, isWebUrl, parseUrl, withScheme } from "@/lib/site"
import { VaultError } from "../types"
import { entriesOf } from "./protocol"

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

/** A login's ID within the vault: its username and the site it is listed under. */
export function loginId(username: string, site: string): string {
  return JSON.stringify([username, site])
}

export function parseLoginId(id: string): { username: string; site: string } {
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
  return { username: parsed[0], site: parsed[1] }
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
export function passwordHost(address: unknown): string | null {
  if (typeof address !== "string" || !address.trim()) return null
  const url = parseUrl(withScheme(address.trim(), "https"))
  if (!url || !isWebUrl(url.href) || url.username || url.password) return null
  return url.hostname
}

/**
 * The host macOS keeps a login under: it drops a leading `www.` from the one it is asked to save, so
 * a login saved on `www.example.com` is listed under `example.com` (macOS 27.0).
 */
export function storedHostOf(host: string): string {
  return host.toLowerCase().replace(/^www\./, "")
}

/**
 * What a reply to a password read says about one login: its password, `null` when the helper has
 * none for it, as for a login with only a passkey, or `undefined` without a unique match.
 * The requested site is the saved login's own host, not the page that offered it. Other
 * logins on related hosts can share the same (often empty) username, and one listed under another
 * site can be saved for this one too, so a login listed under the site comes first.
 */
export function passwordIn(
  reply: Record<string, unknown>,
  username: string,
  site: string,
): string | null | undefined {
  const entries = entriesOf(reply)
  if (!entries.length) return null
  const host = site.toLowerCase()
  const saved = entries
    .filter((entry) => (entry.USR ?? "") === username)
    .map((entry) => {
      const sites: unknown[] =
        Array.isArray(entry.sites) && entry.sites.length
          ? entry.sites
          : [entry.URL]
      return { hosts: sites.map(passwordHost), password: textOf(entry.PWD) }
    })
    .filter(({ hosts }) => hosts.includes(host))
  if (!saved.length) return undefined
  const listedUnderSite = saved.filter(({ hosts }) => hosts[0] === host)
  const candidates = listedUnderSite.length ? listedUnderSite : saved
  const passwords = new Set(
    candidates.flatMap(({ password }) => password || []),
  )
  const [known = null, ...others] = passwords
  return others.length ? undefined : known
}
