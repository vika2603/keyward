import {
  type GeneratorOptions,
  isPasswordOptions,
  keptPasswordOptions,
  usableSymbols,
} from "./generator"
import { isRecord } from "./guards"
import { VaultError } from "./providers/types"
import {
  isMatchType,
  isMenuTrigger,
  type MatchType,
  type MenuTrigger,
} from "./setting-values"
import {
  compileGlobHost,
  formatRegexDomainEntry,
  hostOfSavedUri,
  isHostName,
  isHostOrSubdomain,
  isValidRegex,
  normalizeGlobHost,
  normalizeSiteInput,
  parseRegexDomainEntry,
  parseUrl,
} from "./site"

/**
 * What a site or a rule sets, each item one of the general settings or of the generator's
 * options. An item left out follows the next rule, the parent site or the general settings.
 */
export interface SiteBehavior {
  /** False turns Keyward off on the site: no field icon, no filling and no offer to save. */
  enabled?: boolean
  menuTrigger?: MenuTrigger
  autoSubmit?: boolean
  /** Whether login fields in frames from other sites than the page get the icon and fills. */
  crossSiteFrames?: boolean
  /** Whether the browser's own sign-in dialog gets the popup with the site's logins first. */
  httpAuth?: boolean
  /** Whether a page's passkey sign-in goes to Keyward's menu rather than the browser's own. */
  takeOverPasskeys?: boolean
  /** Whether to offer to save new logins. */
  askSave?: boolean
  /** Whether to offer to update a changed password. */
  askUpdate?: boolean
  /** The vaults a new login is saved to by default; never empty. */
  saveTargets?: string[]
  /** The options of passwords generated for the site's pages, in place of the generator's own. */
  generator?: GeneratorOptions
  /**
   * The vaults whose logins the site gets, by ID, never empty; a provider's kind, such as
   * `bitwarden`, stands for all of its vaults, those added later too.
   */
  vaults?: string[]
  /** How Bitwarden addresses without a match type of their own are compared with the page. */
  match?: MatchType
}

export type SiteBehaviorKey = keyof SiteBehavior

const MAX_VAULT_IDS = 20
const MAX_NAME_LENGTH = 200

/** The value of each item when it is set. */
type BehaviorValues = Required<SiteBehavior>

/** Checks a value read from storage or a file for each item; every item needs one. */
const behaviorValidators: {
  [K in SiteBehaviorKey]: (value: unknown) => value is BehaviorValues[K]
} = {
  enabled: isBoolean,
  menuTrigger: isMenuTrigger,
  autoSubmit: isBoolean,
  crossSiteFrames: isBoolean,
  httpAuth: isBoolean,
  takeOverPasskeys: isBoolean,
  askSave: isBoolean,
  askUpdate: isBoolean,
  saveTargets: isVaultIds,
  generator: isPasswordOptions,
  vaults: isVaultIds,
  match: isMatchType,
}

/** Every item of a behavior, in the order the settings page lists them. */
export const SITE_BEHAVIOR_KEYS =
  Object.keys(behaviorValidators).filter(isSiteBehaviorKey)

function isSiteBehaviorKey(key: string): key is SiteBehaviorKey {
  return Object.hasOwn(behaviorValidators, key)
}

/** A named set of items that any number of sites take on. */
export interface SiteRule {
  /** Pausing keeps site assignments and the rule's priority intact. */
  paused?: boolean
  id: string
  name: string
  behavior: SiteBehavior
}

/** A site, the rules it takes on, and the items it sets itself, which come before its rules'. */
export interface SiteEntry {
  /**
   * The site as written: a host, covering its subdomains; a wildcard host such as
   * `*-staging.example.com`; or a regular expression on the host, written `/.../`.
   */
  site: string
  /** IDs of the rules the site takes on; where several set an item, the one listed first among all rules wins. */
  rules: string[]
  behavior: SiteBehavior
}

export type SiteEntryKind = "host" | "wildcard" | "regex"

/** Whether `host` is an IPv6 address in brackets, as a page's `URL.hostname` gives one. */
function isIpv6Host(host: string): boolean {
  return host.startsWith("[") && parseUrl(`http://${host}/`)?.hostname === host
}

/** How a site is written; null for text that names no site. */
export function siteEntryKind(entry: string): SiteEntryKind | null {
  if (parseRegexDomainEntry(entry) === entry.slice(1, -1)) return "regex"
  if (normalizeGlobHost(entry) === entry) return "wildcard"
  if (hostOfSavedUri(entry) === entry && isHostName(entry)) return "host"
  if (isIpv6Host(entry)) return "host"
  return null
}

/**
 * A site typed by the user, in the form it is kept; null when the text names none. An address
 * gives its host; a bare word needs a scheme, a port or a loopback name to count as one, as it is
 * more likely a typo. Text between slashes, or any text with `asRegex`, is a regular expression.
 */
export function parseSiteEntry(input: string, asRegex = false): string | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  const slashed =
    trimmed.length >= 3 && trimmed.startsWith("/") && trimmed.endsWith("/")
  if (asRegex || slashed) {
    const pattern = slashed ? trimmed.slice(1, -1) : trimmed
    return isValidRegex(pattern) ? formatRegexDomainEntry(pattern) : null
  }
  // A `*` or `?` past the host, as in `https://example.com/login?next=1`, leaves the text an address.
  const glob = normalizeGlobHost(trimmed)
  if (glob) return glob
  const host = normalizeSiteInput(trimmed)?.hostname
  if (!host) return null
  return isHostName(host) || isIpv6Host(host) ? host : null
}

/** Compiled regular expressions of sites, by their source; sites are few and change seldom. */
const compiledRegexes = new Map<string, RegExp | null>()

function regexOf(pattern: string): RegExp | null {
  let regex = compiledRegexes.get(pattern)
  if (regex === undefined) {
    regex = isValidRegex(pattern) ? new RegExp(pattern, "i") : null
    compiledRegexes.set(pattern, regex)
  }
  return regex
}

/**
 * Compare complete fixed labels from the right. At the same domain a glob
 * narrows the inherited parent to matching subdomains. A fully specified
 * child still outranks both. Regexes have no comparable domain suffix.
 */
function specificity(entry: string, host: string) {
  const pattern = parseRegexDomainEntry(entry)
  if (pattern !== null)
    return regexOf(pattern)?.test(host) ? { suffix: -1, literals: 0 } : null

  const glob = normalizeGlobHost(entry)
  if (!glob) {
    if (!isHostOrSubdomain(host, entry)) return null
    return { suffix: entry.replace(/\.$/, "").split(".").length, literals: 0 }
  }
  if (!compileGlobHost(glob).test(host)) return null
  const labels = glob.split(".")
  const lastWildcard = labels.findLastIndex((label) => /[*?]/.test(label))
  return {
    suffix: labels.length - lastWildcard - 1,
    literals: glob.replace(/[.*?]/g, "").length,
  }
}

/** Reordering only resolves ties. It cannot promote a parent over a more specific match. */
export function tiedPatterns(host: string, a: string, b: string) {
  if (a === b) return false
  const name = host.toLowerCase().replace(/\.$/, "")
  const left = specificity(a, name)
  const right = specificity(b, name)
  return (
    !!left &&
    !!right &&
    left.suffix === right.suffix &&
    left.literals === right.literals
  )
}

export function preferPattern(
  sites: SiteEntry[],
  host: string,
  preferred: string,
  before: string,
) {
  const from = sites.findIndex((item) => item.site === preferred)
  const to = sites.findIndex((item) => item.site === before)
  const entry = sites[from]
  if (!entry || to < 0 || from <= to || !tiedPatterns(host, preferred, before))
    return sites
  const next = sites.slice()
  next.splice(from, 1)
  next.splice(to, 0, entry)
  return next
}

/** Stable sorting keeps the site's list order for equally specific patterns. */
export function sitesForHost(
  sites: readonly SiteEntry[],
  host: string,
): SiteEntry[] {
  const name = host.toLowerCase().replace(/\.$/, "")
  const matches: { entry: SiteEntry; suffix: number; literals: number }[] = []
  for (const entry of sites) {
    const rank = specificity(entry.site, name)
    if (rank) matches.push({ entry, ...rank })
  }
  return matches
    .sort((a, b) => b.suffix - a.suffix || b.literals - a.literals)
    .map(({ entry }) => entry)
}

/** Where an item that applies on a host is set: by a site itself, or by a rule the site takes on. */
export interface BehaviorSource {
  site: SiteEntry
  /** Null when the site sets the item itself. */
  rule: SiteRule | null
}

/** What applies on a host, item by item, with where each item is set. */
export interface HostBehavior {
  behavior: SiteBehavior
  sources: { [K in SiteBehaviorKey]?: BehaviorSource }
}

interface Layer {
  behavior: SiteBehavior
  source: BehaviorSource
}

/** Where an item of a site is looked up, in order: the site's own items, then its rules in the order of the rule list. */
function layersOf(site: SiteEntry, rules: readonly SiteRule[]): Layer[] {
  return [
    { behavior: site.behavior, source: { site, rule: null } },
    ...rules
      .filter((rule) => !rule.paused && site.rules.includes(rule.id))
      .map((rule) => ({ behavior: rule.behavior, source: { site, rule } })),
  ]
}

function mergedLayers(layers: readonly Layer[]): HostBehavior {
  const result: HostBehavior = { behavior: {}, sources: {} }
  for (const key of SITE_BEHAVIOR_KEYS) {
    const layer = layers.find(
      (candidate) => candidate.behavior[key] !== undefined,
    )
    if (layer) takeItem(result, layer, key)
  }
  return result
}

function takeItem<K extends SiteBehaviorKey>(
  result: HostBehavior,
  layer: Layer,
  key: K,
): void {
  result.behavior[key] = layer.behavior[key]
  result.sources[key] = layer.source
}

/**
 * What applies on `host`: each item from the closest site that sets it, by itself or through one
 * of its rules, so a subdomain keeps what its parent site sets unless it sets the item too.
 */
export function behaviorForHost(
  sites: readonly SiteEntry[],
  rules: readonly SiteRule[],
  host: string,
): HostBehavior {
  return mergedLayers(layersForHost(sites, rules, host))
}

function layersForHost(
  sites: readonly SiteEntry[],
  rules: readonly SiteRule[],
  host: string,
) {
  return sitesForHost(sites, host).flatMap((site) => layersOf(site, rules))
}

/** Only the settings lookup needs to keep the alternatives behind each winner. */
export function explainHost(
  sites: readonly SiteEntry[],
  rules: readonly SiteRule[],
  host: string,
) {
  const layers = layersForHost(sites, rules, host)
  return {
    ...mergedLayers(layers),
    overridden: (key: SiteBehaviorKey) =>
      layers.filter((layer) => layer.behavior[key] !== undefined).slice(1),
  }
}

/** Resolve a list without scanning every other hostname for each row. Keep patterns
 * in storage order so equal-priority matches agree with a single-host lookup. */
export function listBehaviors(
  sites: readonly SiteEntry[],
  rules: readonly SiteRule[],
) {
  const hosts = new Map<string, SiteEntry>()
  const patterns: SiteEntry[] = []
  for (const entry of sites) {
    if (siteEntryKind(entry.site) === "host")
      hosts.set(entry.site.replace(/\.$/, ""), entry)
    else patterns.push(entry)
  }
  const result = new Map<SiteEntry, HostBehavior>()
  for (const entry of patterns)
    result.set(entry, behaviorForEntry(entry, rules))
  for (const [host, entry] of hosts) {
    const candidates = [entry, ...patterns]
    for (
      let dot = host.indexOf(".");
      dot >= 0;
      dot = host.indexOf(".", dot + 1)
    ) {
      const parent = hosts.get(host.slice(dot + 1))
      if (parent) candidates.push(parent)
    }
    result.set(entry, behaviorForHost(candidates, rules, host))
  }
  return result
}

/** Resolve a single entry without interpreting a wildcard as a concrete host. */
export function behaviorForEntry(
  site: SiteEntry,
  rules: readonly SiteRule[],
): HostBehavior {
  return mergedLayers(layersOf(site, rules))
}

/**
 * `sites` with the offers to save and to update turned off on `host`, by the host's own site,
 * which no other site comes before.
 */
export function withoutSavePrompt(
  sites: readonly SiteEntry[],
  host: string,
): SiteEntry[] {
  const quiet: SiteBehavior = { askSave: false, askUpdate: false }
  const own = sites.find((entry) => entry.site === host)
  if (!own) return [...sites, { site: host, rules: [], behavior: quiet }]
  return sites.map((entry) =>
    entry === own
      ? { ...entry, behavior: { ...entry.behavior, ...quiet } }
      : entry,
  )
}

/**
 * `sites` with `entries` saved: in place of the site `replaced` when it is given, and otherwise
 * each one after the others, or into the entry already there for its site, which then takes on
 * the entry's rules as well and the items it sets in place of its own.
 */
export function withSiteEntries(
  sites: readonly SiteEntry[],
  replaced: string | null,
  entries: readonly SiteEntry[],
): SiteEntry[] {
  if (replaced !== null) {
    // Recheck against the latest settings in case another tab just added a site.
    const index = sites.findIndex((entry) => entry.site === replaced)
    const existing = new Set(sites.map((entry) => entry.site))
    existing.delete(replaced)
    if (index < 0 || entries.some(({ site }) => existing.has(site)))
      throw new VaultError("The site list has changed", "invalidInput")

    // Keep the edited pattern's priority. Additional patterns join at the end.
    const next = [...sites]
    const original =
      entries.find((entry) => entry.site === replaced) ?? entries[0]
    if (original) next[index] = original
    else next.splice(index, 1)
    return next.concat(entries.filter((entry) => entry !== original))
  }
  const result = [...sites]
  for (const added of entries) {
    const index = result.findIndex((entry) => entry.site === added.site)
    const saved = result[index]
    if (!saved) {
      result.push(added)
      continue
    }
    result[index] = {
      site: saved.site,
      rules: [...new Set([...saved.rules, ...added.rules])],
      behavior: { ...saved.behavior, ...added.behavior },
    }
  }
  return result
}

/** Remove just the direct generator override. Preserve rule links and unrelated preferences. */
export function inheritGenerator(sites: SiteEntry[], host: string) {
  return sites.flatMap((entry) => {
    if (entry.site !== host || !entry.behavior.generator) return [entry]
    const { generator: _generator, ...behavior } = entry.behavior
    const next = { ...entry, behavior }
    return setsNothing(next) ? [] : [next]
  })
}

/** Whether a site entry takes on no rule and sets nothing itself, so that it changes nothing. */
export function setsNothing(entry: SiteEntry): boolean {
  return entry.rules.length === 0 && Object.keys(entry.behavior).length === 0
}

/**
 * `sites` with exactly `ruleSites` taking on the rule: those listed gain it, a site not yet
 * there is added with it alone, and the others lose it. A site left setting nothing is dropped,
 * so that taking a site off a rule, or deleting the rule, does not leave it listed for nothing.
 */
export function withRuleSites(
  sites: readonly SiteEntry[],
  ruleId: string,
  ruleSites: readonly string[],
): SiteEntry[] {
  const updated = sites.flatMap((entry) => {
    const listed = ruleSites.includes(entry.site)
    const takesRule = entry.rules.includes(ruleId)
    if (listed && !takesRule)
      return [{ ...entry, rules: [...entry.rules, ruleId] }]
    if (!listed && takesRule) {
      const left = {
        ...entry,
        rules: entry.rules.filter((id) => id !== ruleId),
      }
      return setsNothing(left) ? [] : [left]
    }
    return [entry]
  })
  const added = ruleSites
    .filter((site) => !sites.some((entry) => entry.site === site))
    .map((site) => ({ site, rules: [ruleId], behavior: {} }))
  return [...updated, ...added]
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean"
}

export function isVaultIds(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= MAX_VAULT_IDS &&
    value.every((id) => typeof id === "string" && id.trim().length > 0)
  )
}

/** A behavior from storage or a file, with the items it holds valid values for; unknown items are left out. */
function behaviorFrom(value: Record<string, unknown>): SiteBehavior {
  const behavior: SiteBehavior = {}
  for (const key of SITE_BEHAVIOR_KEYS) takeValidItem(behavior, value, key)
  // A file may give password options more fields than the options have.
  if (behavior.generator)
    behavior.generator = usableSymbols(keptPasswordOptions(behavior.generator))
  return behavior
}

function takeValidItem<K extends SiteBehaviorKey>(
  behavior: SiteBehavior,
  value: Record<string, unknown>,
  key: K,
): void {
  const isValid = behaviorValidators[key]
  const item = value[key]
  if (isValid(item)) behavior[key] = item
}

function siteRuleFrom(value: unknown): SiteRule | null {
  if (!isRecord(value) || !isRecord(value.behavior)) return null
  const { id, name } = value
  if (typeof id !== "string" || !id) return null
  if (typeof name !== "string") return null
  const trimmedName = name.trim()
  if (!trimmedName || trimmedName.length > MAX_NAME_LENGTH) return null
  return {
    id,
    name: trimmedName,
    behavior: behaviorFrom(value.behavior),
    ...(value.paused === true ? { paused: true } : {}),
  }
}

/** The rules a value from storage or a file holds, each the first with its ID; others are left out. */
export function siteRulesFrom(value: unknown): SiteRule[] {
  if (!Array.isArray(value)) return []
  const rules: SiteRule[] = []
  for (const item of value) {
    const rule = siteRuleFrom(item)
    if (rule && !rules.some((kept) => kept.id === rule.id)) rules.push(rule)
  }
  return rules
}

/**
 * The sites a value from storage or a file holds, each the first entry for its site, taking on
 * only rules of `rules`; others are left out.
 */
export function siteEntriesFrom(
  value: unknown,
  rules: readonly SiteRule[],
): SiteEntry[] {
  if (!Array.isArray(value)) return []
  const sites: SiteEntry[] = []
  for (const item of value) {
    if (!isRecord(item) || !isRecord(item.behavior)) continue
    const { site, rules: ruleIds } = item
    if (typeof site !== "string" || siteEntryKind(site) === null) continue
    if (!Array.isArray(ruleIds)) continue
    if (sites.some((kept) => kept.site === site)) continue
    const known = rules
      .map((rule) => rule.id)
      .filter((id) => ruleIds.includes(id))
    sites.push({ site, rules: known, behavior: behaviorFrom(item.behavior) })
  }
  return sites
}

/** The single behavior of a rule saved before 1.5, by its name. */
const LEGACY_BEHAVIORS: Record<string, SiteBehavior> = {
  default: {},
  menuOnFocus: { menuTrigger: "focus" },
  menuOnClick: { menuTrigger: "click" },
  menuOff: { menuTrigger: "off" },
  noSave: { askSave: false, askUpdate: false },
  disabled: { enabled: false },
}

/** A rule saved before 1.5, one host or regular expression with one behavior, as a site of its own. */
function upgradedLegacyRule(rule: Record<string, unknown>): SiteEntry | null {
  const { host, isRegex, behavior: legacyBehavior, match } = rule
  if (typeof host !== "string" || typeof legacyBehavior !== "string")
    return null
  if (!Object.hasOwn(LEGACY_BEHAVIORS, legacyBehavior)) return null
  const site = isRegex === true ? formatRegexDomainEntry(host) : host
  if (siteEntryKind(site) === null) return null
  const behavior: SiteBehavior = { ...LEGACY_BEHAVIORS[legacyBehavior] }
  // Rules saved before the provider field was named so call it `backend`.
  const provider = rule.provider ?? rule.backend
  if (provider === "apple" || provider === "bitwarden")
    behavior.vaults = [provider]
  if (isMatchType(match)) behavior.match = match
  if (isVaultIds(rule.saveTargets)) behavior.saveTargets = rule.saveTargets
  return { site, rules: [], behavior }
}

/** The general settings in force when rules saved before 1.5 are read, which those rules left as they were. */
export interface LegacyGeneralSettings {
  menuTrigger: MenuTrigger
  askSave: boolean
  askUpdate: boolean
  defaultMatch: MatchType
  /** Null when new logins go to the first vault available, which a site cannot name. */
  defaultSaveTarget: string | null
}

/** Every item a rule saved before 1.5 decided on its own, with the general settings for those it left. */
function decidedByLegacyRule(general: LegacyGeneralSettings): SiteBehavior {
  return {
    enabled: true,
    menuTrigger: general.menuTrigger,
    askSave: general.askSave,
    askUpdate: general.askUpdate,
    vaults: ["apple", "bitwarden"],
    match: general.defaultMatch,
    ...(general.defaultSaveTarget
      ? { saveTargets: [general.defaultSaveTarget] }
      : {}),
  }
}

/**
 * Whether `later` may take in a host that `entry` takes in and come after it there: a wider host,
 * any wildcard or regular expression after a host, which may name the same hosts, a later
 * wildcard or any regular expression after a wildcard, and a later regular expression.
 */
function mayFollow(
  entry: SiteEntry,
  entryIndex: number,
  later: SiteEntry,
  laterIndex: number,
): boolean {
  const kind = siteEntryKind(entry.site)
  const laterKind = siteEntryKind(later.site)
  if (kind === "host") {
    if (laterKind !== "host") return true
    return (
      entry.site !== later.site && isHostOrSubdomain(entry.site, later.site)
    )
  }
  if (kind === "wildcard") {
    if (laterKind === "host") return false
    return laterKind === "regex" || laterIndex > entryIndex
  }
  return laterKind === "regex" && laterIndex > entryIndex
}

function copyItem<K extends SiteBehaviorKey>(
  target: SiteBehavior,
  source: SiteBehavior,
  key: K,
): void {
  target[key] = source[key]
}

/**
 * The sites that rules saved by versions before 1.5 name, each rule one site setting its items
 * itself. Such a rule applied alone, deciding every item, where a site takes each item from the
 * closest site that sets it. So a site also sets, to what the rule left in force, each item that a
 * site which may follow it sets: a subdomain that kept Keyward on under a parent that turned it
 * off keeps it on. Of two rules for one site, only the first applied, and only it is kept.
 */
export function upgradeLegacyRules(
  rules: readonly unknown[],
  general: LegacyGeneralSettings,
): SiteEntry[] {
  const sites: SiteEntry[] = []
  for (const rule of rules) {
    if (!isRecord(rule)) continue
    const upgraded = upgradedLegacyRule(rule)
    if (!upgraded) continue
    if (sites.some((entry) => entry.site === upgraded.site)) continue
    sites.push(upgraded)
  }
  const decided = decidedByLegacyRule(general)
  return sites.map((entry, entryIndex) => {
    const behavior: SiteBehavior = { ...entry.behavior }
    sites.forEach((later, laterIndex) => {
      if (laterIndex === entryIndex) return
      if (!mayFollow(entry, entryIndex, later, laterIndex)) return
      for (const key of SITE_BEHAVIOR_KEYS) {
        const leftOpen = behavior[key] === undefined
        const followingSets = later.behavior[key] !== undefined
        if (leftOpen && followingSets && decided[key] !== undefined)
          copyItem(behavior, decided, key)
      }
    })
    return { ...entry, behavior }
  })
}
