import { MatchType, type SiteRule } from "./settings"
import {
  compileGlobHost,
  hostOfSavedUri,
  isHostOrSubdomain,
  normalizeGlobHost,
  normalizeSharingGlob,
  parseRegexDomainEntry,
  parseUrl,
  siteDomainOf,
  withScheme,
} from "./site"
import appleSharedLogins from "./site-data/apple-shared-credentials.json"

/**
 * An entry of Apple's list of sites that share accounts: its domains share logins with each
 * other, or logins saved for its `from` domains also serve its `to` domains, as after a site
 * moved. A domain covers itself and its subdomains, so a host such as id.atlassian.com leaves out
 * the rest of its site.
 */
type SharedLogins =
  | { shared: string[] }
  | { from: string[]; to: string[]; fromDomainsAreObsoleted?: boolean }

const SHARED_LOGINS: readonly SharedLogins[] = appleSharedLogins

interface MatchOptions {
  defaultMatch: MatchType
  equivalentDomains: string[][]
}

interface CompiledDomainGroup {
  /** Concrete registrable domains in the group. */
  domains: string[]
  /** Compiled case-insensitive host regexes in the group. */
  regexes: RegExp[]
}

/**
 * Compiled equivalence groups cached per groups array, since a listing matches every saved address
 * against the same groups. Settings are replaced, never changed in place.
 */
const compiledGroupsCache = new WeakMap<string[][], CompiledDomainGroup[]>()

/** A plain group entry may be any host of its site, such as www.example.com; `/.../` entries compile as host regexes. */
function compiledGroupsOf(groups: string[][]): CompiledDomainGroup[] {
  let compiled = compiledGroupsCache.get(groups)
  if (!compiled) {
    compiled = groups.map((group) => {
      const domains: string[] = []
      const regexes: RegExp[] = []
      for (const raw of group) {
        const trimmed = raw.trim()
        if (!trimmed) continue
        const pattern = parseRegexDomainEntry(trimmed)
        if (pattern !== null) {
          regexes.push(new RegExp(pattern, "i"))
          continue
        }
        const glob = normalizeSharingGlob(trimmed)
        if (glob !== null) {
          regexes.push(compileGlobHost(glob))
          continue
        }
        if (normalizeGlobHost(trimmed) !== null) continue
        domains.push(siteDomainOf(trimmed.toLowerCase()))
      }
      return { domains, regexes }
    })
    compiledGroupsCache.set(groups, compiled)
  }
  return compiled
}

function groupMatchesHost(
  group: CompiledDomainGroup,
  host: string,
  registrableDomain: string,
): boolean {
  return (
    group.domains.includes(registrableDomain) ||
    group.regexes.some((regex) => regex.test(host))
  )
}

/** Whether two hostnames belong to the same site directly or via any equivalent-domain group (including regexes). */
function hostsAreEquivalent(
  pageHost: string,
  savedHost: string,
  groups: string[][],
): boolean {
  const pageDomain = siteDomainOf(pageHost)
  const savedDomain = siteDomainOf(savedHost)
  if (pageDomain === savedDomain) return true
  for (const group of compiledGroupsOf(groups)) {
    if (
      groupMatchesHost(group, pageHost, pageDomain) &&
      groupMatchesHost(group, savedHost, savedDomain)
    ) {
      return true
    }
  }
  return false
}

/** Concrete registrable domains treated as equivalent to `host` via settings groups (including regex matches). */
function equivalentConcreteDomainsOf(
  host: string,
  groups: string[][],
): Set<string> {
  const domain = siteDomainOf(host)
  const result = new Set([domain])
  for (const group of compiledGroupsOf(groups)) {
    if (groupMatchesHost(group, host, domain)) {
      for (const member of group.domains) result.add(member)
    }
  }
  return result
}

function covers(domains: readonly string[], host: string): boolean {
  return domains.some((domain) => isHostOrSubdomain(host, domain))
}

/** The page host `sharedSourcesOf` last answered for, as a listing asks for one page many times. */
let lastSharedSources = { host: "", sources: [] as string[] }

/** The domains of Apple's list whose logins a page on `host` may use, its own included. */
function sharedSourcesOf(host: string): string[] {
  if (lastSharedSources.host === host) return lastSharedSources.sources
  const sources: string[] = []
  for (const entry of SHARED_LOGINS) {
    if ("shared" in entry) {
      if (covers(entry.shared, host)) sources.push(...entry.shared)
    } else if (covers(entry.to, host)) {
      sources.push(...entry.from)
    }
  }
  lastSharedSources = { host, sources }
  return sources
}

/**
 * The other sites whose logins a page on `host` may use: those the settings make equivalent to its
 * site, as registrable domains, and those Apple's list shares logins with, as the list names them.
 */
export function equivalentDomainsOf(
  host: string,
  groups: string[][],
): string[] {
  const domain = siteDomainOf(host)
  const fromSettings = [...equivalentConcreteDomainsOf(host, groups)].filter(
    (member) => member !== domain,
  )
  const fromList = sharedSourcesOf(host).filter(
    (source) => !isHostOrSubdomain(host, source),
  )
  return [...new Set([...fromSettings, ...fromList])]
}

/**
 * Whether a saved address matches a page, using the entry's own match type or the default.
 * Follows Bitwarden's rules: a domain match compares registrable domains, a host match
 * compares host and port, and an address without a scheme is read as http. A domain match also
 * takes the sites the settings make equivalent and those Apple's list shares logins with.
 */
export function uriMatches(
  saved: string,
  match: MatchType | null,
  page: URL,
  options: MatchOptions,
): boolean {
  const type = match ?? options.defaultMatch
  if (type === MatchType.Never || !saved.trim()) return false
  // A login saved for https is not offered to the same site over plain http.
  if (/^https:/i.test(saved.trim()) && page.protocol === "http:") return false
  switch (type) {
    case MatchType.Domain: {
      const host = hostOfSavedUri(saved)
      if (!host) return false
      return (
        hostsAreEquivalent(page.hostname, host, options.equivalentDomains) ||
        covers(sharedSourcesOf(page.hostname), host)
      )
    }
    case MatchType.Host: {
      const url = parseUrl(withScheme(saved, "http"))
      return !!url && url.host.toLowerCase() === page.host.toLowerCase()
    }
    case MatchType.StartsWith:
      return page.href.startsWith(saved)
    case MatchType.Exact:
      return page.href === saved
    case MatchType.RegularExpression:
      try {
        return new RegExp(saved, "i").test(page.href)
      } catch {
        return false
      }
    default:
      return false
  }
}

/**
 * The most specific site rule for a host: exact/subdomain host rules match first by longest host,
 * then wildcard glob rules, and finally regex rules in saved order.
 */
export function ruleForHost(rules: SiteRule[], host: string): SiteRule | null {
  let bestHost: SiteRule | null = null
  for (const rule of rules) {
    if (rule.isRegex || normalizeGlobHost(rule.host) !== null) continue
    if (!isHostOrSubdomain(host, rule.host)) continue
    if (!bestHost || rule.host.length > bestHost.host.length) bestHost = rule
  }
  if (bestHost) return bestHost
  for (const rule of rules) {
    if (rule.isRegex) continue
    const glob = normalizeGlobHost(rule.host)
    if (glob !== null && compileGlobHost(glob).test(host)) return rule
  }
  for (const rule of rules) {
    if (!rule.isRegex || !rule.host.trim()) continue
    try {
      if (new RegExp(rule.host, "i").test(host)) return rule
    } catch {
      // Ignore malformed stored regex rules instead of breaking page matching.
    }
  }
  return null
}
