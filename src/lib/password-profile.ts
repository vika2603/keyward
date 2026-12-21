import { generatePassword, getGeneratorOptions } from "./generator"
import { type FieldRules, passwordLimitsFor } from "./password-rules"
import { getSettings } from "./settings"
import { behaviorForHost } from "./site-rules"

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
  return {
    host,
    defaults,
    options: match?.behavior.generator ?? defaults,
    source: source
      ? { site: source.site.site, rule: source.rule?.name ?? null }
      : null,
    limits: host ? passwordLimitsFor(host, field, !!source) : null,
  }
}

/** Login editors share the page generator's site policy, without field-specific limits. */
export async function generateForHost(host: string | null) {
  const { options, limits } = await passwordProfileFor(host)
  return generatePassword(options, limits)
}

export type PasswordProfile = Awaited<ReturnType<typeof passwordProfileFor>>
