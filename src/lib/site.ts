import { getDomain, getHostname } from "tldts"
import { isLoopbackHost } from "./loopback"

export { isLoopbackHost }

export function isWebUrl(url: string | undefined | null): url is string {
  return !!url && /^https?:\/\//i.test(url)
}

export function parseUrl(url: string | undefined | null): URL | null {
  return url ? URL.parse(url) : null
}

/** The registrable domain, such as `github.com` for `gist.github.com`; IP addresses and hosts without one map to themselves. */
export function siteDomainOf(host: string): string {
  return getDomain(host, { allowPrivateDomains: true }) ?? host.toLowerCase()
}

/**
 * Hosts whose icon can stand for `host`, best first: the host itself, then its registrable domain
 * and that domain's www form. The browser keeps icons by the host it visited, and a bare domain
 * that redirects to its www form, as google.com does, has none of its own.
 */
export function iconHostsOf(host: string): string[] {
  const own = host.toLowerCase()
  const domain = getDomain(own, { allowPrivateDomains: true })
  if (!domain) return [own]
  return [...new Set([own, domain, `www.${domain}`])]
}

/** True when `host` equals `parent` or is one of its subdomains. */
export function isHostOrSubdomain(host: string, parent: string): boolean {
  const hostName = host.toLowerCase().replace(/\.$/, "")
  const parentName = parent.toLowerCase().replace(/\.$/, "")
  return hostName === parentName || hostName.endsWith(`.${parentName}`)
}

/**
 * True when `host` is `site` or one of its subdomains within the same registrable domain. A site
 * never reaches past that domain: `ts.net` covers no tailnet such as `example.ts.net`, and
 * `amazonaws.com` no bucket under `s3.amazonaws.com`, as each is a site of its own owner.
 */
export function isPartOfSite(host: string, site: string): boolean {
  return (
    isHostOrSubdomain(host, site) && isHostOrSubdomain(site, siteDomainOf(host))
  )
}

/** Whether `pattern` is a regular expression JavaScript can compile, and not only blanks. */
export function isValidRegex(pattern: string): boolean {
  if (!pattern.trim()) return false
  try {
    new RegExp(pattern, "i")
    return true
  } catch {
    return false
  }
}

const SCHEME_PREFIX = /^[a-z][a-z0-9+.-]*:\/\//i

/** `address` as it is when it starts with a scheme and `//`, such as `ftp://`; otherwise behind `scheme://`. */
export function withScheme(address: string, scheme: "http" | "https"): string {
  return SCHEME_PREFIX.test(address) ? address : `${scheme}://${address}`
}

/**
 * Whether a saved address names a web page: an http or https URL, or an address without a scheme,
 * read as http. An app's address such as `androidapp://com.example.app` names no web host.
 */
export function isWebAddress(uri: string): boolean {
  const trimmed = uri.trim()
  return isWebUrl(trimmed) || !SCHEME_PREFIX.test(trimmed)
}

/**
 * Whether `host` is labels of ASCII letters, digits and hyphens joined by single dots, such as a
 * punycode domain or an IPv4 address. A trailing dot, an empty label or an IPv6 address fails.
 */
export function isHostName(host: string): boolean {
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*$/i.test(host)
}

/** Host name of a saved address, which may lack a scheme. */
export function hostOfSavedUri(uri: string): string | null {
  const trimmed = uri.trim()
  if (!trimmed) return null
  return getHostname(withScheme(trimmed, "http"))?.toLowerCase() ?? null
}

/**
 * Accepts a bare host or a URL typed by the user and returns a web URL, or null. A bare word is a
 * host only with a dot, a port or a loopback name, as it could as well be a search or a typo. A bare
 * host is read as https, but a loopback one as http: local servers serve plain http, and a login
 * saved for https is never offered on an http page.
 */
export function normalizeSiteInput(input: string): URL | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  const typedScheme = isWebUrl(trimmed)
  let url = parseUrl(typedScheme ? trimmed : `https://${trimmed}`)
  if (!url) return null
  const isLoopback = isLoopbackHost(url.hostname)
  if (!typedScheme && isLoopback) url = parseUrl(`http://${trimmed}`)
  if (!url) return null
  if (!isLoopback && !/^[a-z0-9.-]+$/i.test(url.hostname)) return null
  const namesHost =
    typedScheme || isLoopback || url.port !== "" || url.hostname.includes(".")
  return namesHost ? url : null
}

/** Preserve a saved web address's scheme, port and path without forwarding credentials or tokens. */
export function savedWebUrl(address: string | undefined): URL | null {
  if (!address || !isWebAddress(address)) return null
  const url = normalizeSiteInput(address)
  if (!url || url.username || url.password) return null
  url.search = ""
  url.hash = ""
  return url
}

export function savedWebUrls(addresses: string[]): string[] {
  return addresses.flatMap((address) => savedWebUrl(address)?.href ?? [])
}

/** An email address pasted into search is a username, not a URL with user info. */
export function searchSite(query: string) {
  if (query.includes("@") && !isWebUrl(query.trim())) return null
  const site = normalizeSiteInput(query)
  if (site) {
    site.username = ""
    site.password = ""
  }
  return site
}

/**
 * Extracts the inner regex pattern from an equivalent-domain regex entry (`/.../`), returning null
 * for plain domains or syntactically invalid regular expressions.
 */
export function parseRegexDomainEntry(entry: string): string | null {
  const trimmed = entry.trim()
  if (trimmed.length < 3 || !trimmed.startsWith("/") || !trimmed.endsWith("/"))
    return null
  const pattern = trimmed.slice(1, -1)
  return isValidRegex(pattern) ? pattern : null
}

/** Formats a validated regex pattern into the canonical `/pattern/` equivalent-domain entry. */
export function formatRegexDomainEntry(pattern: string): string {
  return `/${pattern.trim()}/`
}

/**
 * Normalizes a wildcard hostname pattern containing `*` or `?` (e.g. `*-staging.example.com` or
 * `10.0.*.*`), returning null for plain hosts, overly broad patterns (`*`, `*.*`), or invalid syntax.
 */
export function normalizeGlobHost(input: string): string | null {
  let text = input.trim().toLowerCase()
  if (!text || !/[*?]/.test(text)) return null
  text = text.replace(/^https?:\/\//, "").split(/[/?#]/, 1)[0] ?? ""
  if (!text || !/[*?]/.test(text)) return null
  if (!/^[a-z0-9.*?-]+$/.test(text)) return null
  // Require a dot and at least one literal host character so `*` or `*.*` cannot match every site.
  if (!text.includes(".") || !/[a-z0-9]/.test(text)) return null
  if (text.startsWith(".") || text.endsWith(".") || text.includes(".."))
    return null
  return text
}

/** Whether a wildcard pattern is written like an IPv4 address, such as `10.0.*.*`. */
function isIpv4Glob(glob: string): boolean {
  return /^[\d*?]+(\.[\d*?]+){3}$/.test(glob)
}

/**
 * Compiles a normalized wildcard host pattern into a full-host regex. Wildcards of an IPv4 pattern
 * stand for digits only, so `10.0.*.*` does not match a domain such as `10.0.evil.com`.
 */
export function compileGlobHost(glob: string): RegExp {
  if (isIpv4Glob(glob)) {
    const digits = glob
      .replaceAll(".", "\\.")
      .replaceAll("*", "\\d+")
      .replaceAll("?", "\\d")
    return new RegExp(`^${digits}$`)
  }
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replaceAll("*", ".*")
    .replaceAll("?", ".")
  return new RegExp(`^${escaped}$`, "i")
}

/**
 * A wildcard pattern safe for sharing credentials across hosts in equivalent-domain groups.
 * Requires either an IPv4 pattern with a fixed first octet or a concrete registrable domain after
 * the last wildcard, so overly broad patterns like `example.*`, `*.com`, or `*.github.io` are
 * rejected.
 */
export function normalizeSharingGlob(input: string): string | null {
  const glob = normalizeGlobHost(input)
  if (glob === null) return null
  if (isIpv4Glob(glob)) return /^\d+\./.test(glob) ? glob : null
  const labels = glob.split(".")
  const lastWildcard = labels.findLastIndex((label) => /[*?]/.test(label))
  const fixedSuffix = labels.slice(lastWildcard + 1).join(".")
  if (!fixedSuffix) return null
  return getDomain(fixedSuffix, { allowPrivateDomains: true }) !== null
    ? glob
    : null
}
