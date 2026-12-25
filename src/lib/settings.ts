import { storage } from "wxt/utils/storage"
import { appendsCode } from "./appended-code"
import {
  type GeneratorOptions,
  generatorOptionsItem,
  isPasswordOptions,
  needsSymbols,
  passwordPreferences,
} from "./generator"
import { isRecord } from "./guards"
import type { HintPosition } from "./login-method"
import {
  fieldRules,
  isSavedFields,
  type SavedField,
  withFieldWrite,
} from "./saved-fields"
import { serialQueue } from "./serial-queue"
import {
  isMatchType,
  isMenuTrigger,
  MatchType,
  type MenuTrigger,
} from "./setting-values"
import {
  hostOfSavedUri,
  normalizeSharingGlob,
  parseRegexDomainEntry,
} from "./site"
import {
  behaviorForHost,
  isVaultIds,
  type LegacyGeneralSettings,
  type SiteBehavior,
  type SiteEntry,
  type SiteRule,
  siteEntriesFrom,
  siteRulesFrom,
  upgradeLegacyRules,
} from "./site-rules"

export { MatchType, type MenuTrigger }

/** The delays the settings offer for clearing a copied password, in seconds. */
export const CLIPBOARD_CLEAR_SECONDS = [30, 60, 120, 300] as const
export type ClipboardClearSeconds = (typeof CLIPBOARD_CLEAR_SECONDS)[number]

/** The idle times the settings offer before Bitwarden accounts lock, in minutes. */
export const AUTO_LOCK_MINUTES = [1, 5, 15, 30, 60, 240] as const
export type AutoLockMinutes = (typeof AUTO_LOCK_MINUTES)[number]

export interface Settings {
  defaultEnabled: boolean
  defaultVaults: string[] | null
  appleEnabled: boolean
  menuTrigger: MenuTrigger
  /**
   * Whether login fields in frames from a site other than the page's get the icon and fills;
   * frames of the page's own site always do.
   */
  crossSiteFrames: boolean
  autoSubmit: boolean
  askSave: boolean
  askUpdate: boolean
  /** Whether the browser's own offer to save passwords is turned off while Keyward asks instead. */
  takeOverSaving: boolean
  /** Whether a page's passkey sign-in is offered in Keyward's menu instead of the browser's list. */
  takeOverPasskeys: boolean
  /** Whether the browser's context menu fills and copies the page's logins. */
  contextMenu: boolean
  /**
   * Whether a site that asks for a login through the browser's own sign-in dialog gets the popup
   * with its logins first.
   */
  httpAuth: boolean
  /** Seconds after copying a password before the clipboard is overwritten; null never. */
  clipboardClearSeconds: ClipboardClearSeconds | null
  defaultMatch: MatchType
  /** Vault ID new logins are saved to by default; null picks the first available one. */
  defaultSaveTarget: string | null
  /** Minutes without use before Bitwarden accounts lock; null only when the browser quits. */
  autoLockMinutes: AutoLockMinutes | null
  /** Whether Bitwarden accounts lock when the computer's screen locks. */
  lockOnSystemLock: boolean
  /** Whether the toolbar button shows how many logins the active tab's page has. */
  loginCountBadge: boolean
  theme: "system" | "light" | "dark"
  density: "standard" | "compact"
  /** Interface language; "system" follows the browser. */
  language: "system" | "zh-CN" | "en"
  /** Named sets of items that sites take on; where several set an item on a site, the first listed wins. */
  rules: SiteRule[]
  /** Sites with the rules they take on and what they set themselves. */
  sites: SiteEntry[]
  /**
   * Groups of sites that share logins. A host stands for its whole registrable domain; wildcard
   * and `/regex/` entries match the page's host.
   */
  equivalentDomains: string[][]
}

export const defaultSettings: Settings = {
  defaultEnabled: true,
  defaultVaults: null,
  appleEnabled: false,
  menuTrigger: "focus",
  crossSiteFrames: true,
  autoSubmit: false,
  askSave: true,
  askUpdate: true,
  takeOverSaving: true,
  takeOverPasskeys: true,
  contextMenu: true,
  httpAuth: true,
  clipboardClearSeconds: 30,
  defaultMatch: MatchType.Domain,
  defaultSaveTarget: null,
  autoLockMinutes: 15,
  lockOnSystemLock: true,
  loginCountBadge: true,
  theme: "system",
  density: "standard",
  language: "system",
  rules: [],
  sites: [],
  equivalentDomains: [],
}

/** The settings as stored, which may still hold the site rules of versions before 1.5. */
type StoredSettings = Omit<
  Settings,
  "rules" | "sites" | "equivalentDomains"
> & {
  rules?: unknown
  sites?: unknown
  equivalentDomains?: unknown
  /** The rules of versions before 1.5, each one site with one behavior. */
  siteRules?: unknown
}

/** The stored settings, to watch; read them through `getSettings`, which brings older ones up to date. */
export const settingsItem = storage.defineItem<StoredSettings>(
  "local:settings",
  { fallback: defaultSettings },
)

/** The general settings of stored settings or a file that its site rules of versions before 1.5 left in force. */
function legacyGeneralOf(
  source: Record<string, unknown>,
): LegacyGeneralSettings {
  const booleanOr = (value: unknown, fallback: boolean) =>
    typeof value === "boolean" ? value : fallback
  return {
    menuTrigger: isMenuTrigger(source.menuTrigger)
      ? source.menuTrigger
      : defaultSettings.menuTrigger,
    askSave: booleanOr(source.askSave, defaultSettings.askSave),
    askUpdate: booleanOr(source.askUpdate, defaultSettings.askUpdate),
    defaultMatch: isMatchType(source.defaultMatch)
      ? source.defaultMatch
      : defaultSettings.defaultMatch,
    defaultSaveTarget:
      typeof source.defaultSaveTarget === "string"
        ? source.defaultSaveTarget
        : null,
  }
}

/**
 * The sites in storage or a file; with none there, those its site rules of versions before 1.5
 * name, read against the general settings `source` holds.
 */
function sitesFrom(
  sites: unknown,
  rules: readonly SiteRule[],
  source: Record<string, unknown>,
): SiteEntry[] {
  if (Array.isArray(sites)) return siteEntriesFrom(sites, rules)
  const { siteRules } = source
  return upgradeLegacyRules(
    Array.isArray(siteRules) ? siteRules : [],
    legacyGeneralOf(source),
  )
}

function isPatternDomainEntry(entry: string): boolean {
  return (
    parseRegexDomainEntry(entry) !== null ||
    normalizeSharingGlob(entry) === entry
  )
}

function isDomainGroup(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length === 0) return false
  const validEntries = value.every(
    (entry) =>
      typeof entry === "string" &&
      (hostOfSavedUri(entry) === entry || isPatternDomainEntry(entry)),
  )
  if (!validEntries) return false
  const hasPattern = value.some(
    (entry) => typeof entry === "string" && isPatternDomainEntry(entry),
  )
  return value.length >= 2 || hasPattern
}

function domainGroupsFrom(value: unknown): string[][] {
  return Array.isArray(value) ? value.filter(isDomainGroup) : []
}

type GeneralKey = Exclude<
  keyof Settings,
  "rules" | "sites" | "equivalentDomains"
>
type GeneralSettings = Pick<Settings, GeneralKey>

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean"
}

function orNull<T>(check: (value: unknown) => value is T) {
  return (value: unknown): value is T | null => value === null || check(value)
}

/** Which stored values each general setting takes; any other gives way to its default. */
const generalChecks: {
  [Key in GeneralKey]: (value: unknown) => value is Settings[Key]
} = {
  defaultEnabled: isBoolean,
  defaultVaults: orNull(isVaultIds),
  appleEnabled: isBoolean,
  menuTrigger: isMenuTrigger,
  crossSiteFrames: isBoolean,
  autoSubmit: isBoolean,
  askSave: isBoolean,
  askUpdate: isBoolean,
  takeOverSaving: isBoolean,
  takeOverPasskeys: isBoolean,
  contextMenu: isBoolean,
  httpAuth: isBoolean,
  clipboardClearSeconds: orNull(oneOf(CLIPBOARD_CLEAR_SECONDS)),
  defaultMatch: isMatchType,
  defaultSaveTarget: orNull(
    (value: unknown): value is string => typeof value === "string",
  ),
  autoLockMinutes: orNull(oneOf(AUTO_LOCK_MINUTES)),
  lockOnSystemLock: isBoolean,
  loginCountBadge: isBoolean,
  theme: oneOf(["system", "light", "dark"] as const),
  density: oneOf(["standard", "compact"] as const),
  language: oneOf(["system", "zh-CN", "en"] as const),
}

function keepStored<Key extends GeneralKey>(
  general: GeneralSettings,
  stored: Record<string, unknown>,
  key: Key,
): void {
  const value = stored[key]
  if (generalChecks[key](value)) general[key] = value
}

/**
 * The general settings as stored, each with a value it can hold; a value this version cannot read,
 * as one a later version wrote, gives way to the default.
 */
export function generalSettingsFrom(value: unknown): GeneralSettings {
  const stored = isRecord(value) ? value : {}
  const {
    rules: _rules,
    sites: _sites,
    equivalentDomains: _domains,
    ...general
  } = defaultSettings
  for (const key of Object.keys(generalChecks) as GeneralKey[])
    keepStored(general, stored, key)
  return general
}

export async function getSettings(): Promise<Settings> {
  const stored: unknown = await settingsItem.getValue()
  const saved = isRecord(stored) ? stored : {}
  const savedRules = siteRulesFrom(saved.rules)
  return {
    ...generalSettingsFrom(saved),
    rules: savedRules,
    sites: sitesFrom(saved.sites, savedRules, saved),
    equivalentDomains: domainGroupsFrom(saved.equivalentDomains),
  }
}

const localWrites = serialQueue()

/** A change to a list can depend on edits made while the caller was showing it. */
export type SettingsChange =
  | Partial<Settings>
  | ((current: Settings) => Partial<Settings>)

/** Serialize the whole read/merge/write across settings tabs, the popup and the worker. */
export function updateSettings(
  change: SettingsChange,
  generatorOptions?: GeneratorOptions,
  fields?: SavedField[],
): Promise<Settings> {
  const save = async () => {
    const current = await getSettings()
    const patch = typeof change === "function" ? change(current) : change
    const next = { ...current, ...patch }
    if (generatorOptions || fields) {
      // Apply a confirmed import together, without clearing keys omitted by older files.
      const commit = () =>
        storage.setItems([
          { item: settingsItem, value: next },
          ...(generatorOptions
            ? [{ item: generatorOptionsItem, value: generatorOptions }]
            : []),
          ...(fields ? [{ item: fieldRules, value: fields }] : []),
        ])
      await (fields ? withFieldWrite(commit) : commit())
    } else await settingsItem.setValue(next)
    return next
  }
  if (!globalThis.navigator?.locks) return localWrites(save)
  return navigator.locks.request("keyward.settings", save)
}

/** The settings that apply on a site: the general ones, with what the site's rules set in their place. */
export interface SiteSettings {
  enabled: boolean
  menuTrigger: MenuTrigger
  autoSubmit: boolean
  crossSiteFrames: boolean
  httpAuth: boolean
  takeOverPasskeys: boolean
  askSave: boolean
  askUpdate: boolean
  /** The vaults a new login is saved to by default; empty to follow the general default. */
  saveTargets: string[]
  /** The options of passwords generated for the site; null to use the generator's own. */
  generator: GeneratorOptions | null
  /** The vaults whose logins the site gets, as `SiteBehavior.vaults` names them; null for all. */
  vaults: string[] | null
  defaultMatch: MatchType
}

export function siteSettingsFor(
  settings: Settings,
  host: string,
): SiteSettings {
  const { behavior } = behaviorForHost(settings.sites, settings.rules, host)
  return siteSettingsOf(settings, behavior, host)
}

/** The settings that apply where `behavior` is what the sites and rules set. */
export function siteSettingsOf(
  settings: Settings,
  behavior: SiteBehavior,
  host?: string,
): SiteSettings {
  return {
    enabled: behavior.enabled ?? settings.defaultEnabled,
    menuTrigger: behavior.menuTrigger ?? settings.menuTrigger,
    autoSubmit:
      behavior.autoSubmit ??
      (settings.autoSubmit && !(host && appendsCode(host))),
    crossSiteFrames: behavior.crossSiteFrames ?? settings.crossSiteFrames,
    httpAuth: behavior.httpAuth ?? settings.httpAuth,
    takeOverPasskeys: behavior.takeOverPasskeys ?? settings.takeOverPasskeys,
    askSave: behavior.askSave ?? settings.askSave,
    askUpdate: behavior.askUpdate ?? settings.askUpdate,
    saveTargets: behavior.saveTargets ?? [],
    generator: behavior.generator ?? null,
    vaults: behavior.vaults ?? settings.defaultVaults,
    defaultMatch: behavior.match ?? settings.defaultMatch,
  }
}

/** The parts of the settings that a configuration export carries. */
const exportableKeys = [
  "defaultEnabled",
  "defaultVaults",
  "defaultSaveTarget",
  "menuTrigger",
  "crossSiteFrames",
  "autoSubmit",
  "askSave",
  "askUpdate",
  "takeOverSaving",
  "takeOverPasskeys",
  "contextMenu",
  "httpAuth",
  "clipboardClearSeconds",
  "defaultMatch",
  "rules",
  "sites",
  "equivalentDomains",
] as const satisfies readonly (keyof Settings)[]

type ExportableKey = (typeof exportableKeys)[number]

export type ExportedSettings = Pick<Settings, ExportableKey> & {
  generatorOptions?: GeneratorOptions
  fieldRoles?: SavedField[]
}

const SETTINGS_FILE_FORMAT = "keyward-settings"

export type SitePreferences = Pick<
  ExportedSettings,
  "sites" | "rules" | "fieldRoles"
>

/** A subset of a settings file, also readable by the general settings importer. */
export function sitePreferencesFile(
  { sites, rules }: SitePreferences,
  fields?: SavedField[],
) {
  return {
    format: SETTINGS_FILE_FORMAT,
    settings: { sites, rules, ...(fields && { fieldRoles: fields }) },
  }
}

/** A replacement must not silently drop malformed sites, references or settings. */
export function importedSitePreferences(data: unknown): SitePreferences | null {
  if (!isRecord(data) || !isRecord(data.settings)) return null
  const parsed = importedSettings(data)
  if (!parsed?.rules || !parsed.sites) return null
  const { sites, rules } = parsed
  if (
    !sameValues(data.settings.sites, sites) ||
    !sameValues(data.settings.rules, rules)
  )
    return null
  return {
    sites,
    rules,
    ...(parsed.fieldRoles && { fieldRoles: parsed.fieldRoles }),
  }
}

function sameValues(input: unknown, parsed: unknown): boolean {
  if (input === parsed) return true
  if (Array.isArray(input))
    return (
      Array.isArray(parsed) &&
      input.length === parsed.length &&
      input.every((value, index) => sameValues(value, parsed[index]))
    )
  if (!isRecord(input) || !isRecord(parsed)) return false
  const keys = Object.keys(input)
  return (
    keys.length === Object.keys(parsed).length &&
    keys.every(
      (key) =>
        Object.hasOwn(parsed, key) && sameValues(input[key], parsed[key]),
    )
  )
}

/** The contents of a settings file for the given settings. */
export function settingsFile(
  settings: Settings,
  generatorOptions: GeneratorOptions,
  fields?: SavedField[],
): {
  format: string
  settings: ExportedSettings
} {
  return {
    format: SETTINGS_FILE_FORMAT,
    settings: {
      ...(Object.fromEntries(
        exportableKeys.map((key) => [key, settings[key]]),
      ) as Pick<Settings, ExportableKey>),
      generatorOptions: passwordPreferences(generatorOptions),
      ...(fields && { fieldRoles: fields }),
    },
  }
}

function oneOf<T>(values: readonly T[]) {
  return (value: unknown): value is T => values.includes(value as T)
}

/**
 * How a settings file's value for each exported setting is read: the value when it is one the
 * settings could hold, cleaned where needed, and undefined otherwise. Every exported setting
 * needs one, so an import cannot leave out what an export writes. A file may hold the settings of
 * any version, so the whole file is at hand as well.
 */
const importers: {
  [K in ExportableKey]: (
    value: unknown,
    file: Record<string, unknown>,
  ) => ExportedSettings[K] | undefined
} = {
  defaultEnabled: importBoolean,
  defaultSaveTarget: (value) =>
    generalChecks.defaultSaveTarget(value) ? value : undefined,
  defaultVaults: (value) =>
    generalChecks.defaultVaults(value) ? value : undefined,
  menuTrigger: (value) => (isMenuTrigger(value) ? value : undefined),
  crossSiteFrames: importBoolean,
  autoSubmit: importBoolean,
  askSave: importBoolean,
  askUpdate: importBoolean,
  takeOverSaving: importBoolean,
  takeOverPasskeys: importBoolean,
  contextMenu: importBoolean,
  httpAuth: importBoolean,
  clipboardClearSeconds: (value) =>
    value === null || oneOf(CLIPBOARD_CLEAR_SECONDS)(value) ? value : undefined,
  defaultMatch: (value) => (isMatchType(value) ? value : undefined),
  rules: (value) => (Array.isArray(value) ? siteRulesFrom(value) : undefined),
  // Files of versions before 1.5 name their sites by site rules of one site each.
  sites: (value, file) =>
    Array.isArray(value) || Array.isArray(file.siteRules)
      ? sitesFrom(value, siteRulesFrom(file.rules), file)
      : undefined,
  equivalentDomains: (value) =>
    Array.isArray(value) ? domainGroupsFrom(value) : undefined,
}

function importBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined
}

function importSetting<K extends ExportableKey>(
  key: K,
  input: Record<string, unknown>,
  result: Partial<ExportedSettings>,
): void {
  const value = importers[key](input[key], input)
  if (value !== undefined) result[key] = value
}

/** The settings a settings file holds, each kept only with a value the settings could hold; null for another file. */
export function importedSettings(
  data: unknown,
): Partial<ExportedSettings> | null {
  if (!isRecord(data) || data.format !== SETTINGS_FILE_FORMAT) return null
  const importedData = data.settings
  if (!isRecord(importedData)) return null
  const result: Partial<ExportedSettings> = {}
  if (Object.hasOwn(importedData, "fieldRoles")) {
    if (!isSavedFields(importedData.fieldRoles)) return null
    result.fieldRoles = importedData.fieldRoles
  }
  for (const key of exportableKeys) importSetting(key, importedData, result)
  if (
    isPasswordOptions(importedData.generatorOptions, Infinity) &&
    !needsSymbols(importedData.generatorOptions)
  )
    result.generatorOptions = passwordPreferences(importedData.generatorOptions)
  return result
}

// Kept local to the device, outside settings imports. Disabling hints preserves choices.
export const rememberLoginMethods = storage.defineItem<boolean>(
  "local:rememberLoginMethods",
  { fallback: false },
)
export const loginHintPosition = storage.defineItem<HintPosition>(
  "local:loginHintPosition",
  { fallback: "top-right" },
)

// Ranking and recent fills clear their history on opt-out.
export const rankSiteLogins = storage.defineItem<boolean>(
  "local:rankSiteLogins",
  { fallback: false },
)

export const rememberRecentFills = storage.defineItem<boolean>(
  "local:rememberRecentFills",
  {
    fallback: false,
  },
)
