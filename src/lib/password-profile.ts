import {
  type GeneratorOptions,
  generatePassword,
  getGeneratorOptions,
  keptPasswordOptions,
  LENGTH_MAX,
  passwordLength,
  samePasswordOptions,
} from "./generator"
import { type FieldRules, passwordLimitsFor } from "./password-rules"
import { getSettings, updateSettings } from "./settings"
import { behaviorForHost, siteEntryKind, withSiteEntries } from "./site-rules"

/** Resolve a host once, without reading any vaults. Keep the source for the popup. */
export async function passwordProfileFor(
  host: string | null,
  field: FieldRules | null = null,
) {
  const [defaults, settings] = await Promise.all([
    getGeneratorOptions(),
    host ? getSettings() : null,
  ])
  const match =
    settings && host
      ? behaviorForHost(settings.sites, settings.rules, host)
      : null
  const source = match?.sources.generator
  const limits = host ? passwordLimitsFor(host, field, !!source) : null
  const base = match?.behavior.generator ?? defaults
  const options =
    source || (limits?.allowed && !field?.hints?.excluded) || field?.rules
      ? base
      : adaptToHints(base, field)
  return {
    host,
    defaults,
    options,
    source: source
      ? { site: source.site.site, rule: source.rule?.name ?? null }
      : null,
    limits,
  }
}

/** Login editors share the page generator's site policy, without field-specific limits. */
export async function generateForHost(host: string | null) {
  const { options, limits } = await passwordProfileFor(host)
  return generatePassword(options, limits)
}

export type PasswordProfile = Awaited<ReturnType<typeof passwordProfileFor>>

function adaptToHints(
  base: GeneratorOptions,
  field: FieldRules | null,
): GeneratorOptions {
  const hints = field?.hints
  if (!hints) return base
  const min = Math.max(hints.min ?? 0, field?.minLength ?? 0)
  const max = Math.min(hints.max ?? LENGTH_MAX, field?.maxLength ?? LENGTH_MAX)
  if (max < 8 || min > max || (hints.max && hints.max > LENGTH_MAX)) return base
  const options = {
    ...base,
    length: Math.min(max, Math.max(min, base.length)),
    upper: base.upper || hints.upper,
    lower: base.lower || hints.lower,
    digits: base.digits || hints.digits,
    symbols: !hints.alphanumeric && (base.symbols || hints.symbols),
  }
  if (hints.alphanumeric && !options.upper && !options.lower && !options.digits)
    return base
  if (passwordLength(options) > max) return base
  return options
}

/** Only offer settings the normal site editor can reproduce. */
export function suggestedSiteOptions(profile: PasswordProfile) {
  const { host, source, options, limits, defaults } = profile
  if (
    !host ||
    source ||
    siteEntryKind(host) !== "host" ||
    limits?.allowed ||
    limits?.maxConsecutive
  )
    return null
  const length = passwordLength(options, limits)
  const next = keptPasswordOptions({ ...options, length })
  if (
    length < 8 ||
    passwordLength(next) !== length ||
    !samePasswordOptions(next, { ...options, length }) ||
    samePasswordOptions(next, defaults)
  )
    return null
  return next
}

export async function saveSuggestedOptions(
  host: string,
  generator: GeneratorOptions,
) {
  await updateSettings(({ sites, rules }) => {
    if (behaviorForHost(sites, rules, host).sources.generator) return {}
    return {
      sites: withSiteEntries(sites, null, [
        { site: host, rules: [], behavior: { generator } },
      ]),
    }
  })
}
