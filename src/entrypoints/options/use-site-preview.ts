import { useEffect, useMemo, useState } from "react"
import {
  defaultGeneratorOptions,
  type GeneratorOptions,
  generatorOptionsFrom,
  generatorOptionsItem,
  getGeneratorOptions,
  passwordLength,
} from "@/lib/generator"
import { passwordLimitsFor } from "@/lib/password-rules"
import { type Settings, siteSettingsOf } from "@/lib/settings"
import type { SiteBehavior } from "@/lib/site-rules"
import type { VaultNames } from "./site-rule-names"

export function useDefaultPassword() {
  const [defaults, setDefaults] = useState<GeneratorOptions | null>(null)
  useEffect(() => {
    // A storage event supersedes the initial read, even if its promise resolves last.
    let awaitingInitial = true
    const stop = generatorOptionsItem.watch((saved) => {
      awaitingInitial = false
      setDefaults(generatorOptionsFrom(saved))
    })
    void getGeneratorOptions()
      .catch(() => defaultGeneratorOptions)
      .then((saved) => {
        if (awaitingInitial) setDefaults(saved)
      })
    return () => {
      awaitingInitial = false
      stop()
    }
  }, [])
  return defaults
}

/** Resolve display-only fallbacks without copying them into a site's saved overrides. */
export function useSitePreview(
  settings: Settings,
  behavior: SiteBehavior,
  vaultNames: VaultNames,
  host?: string,
) {
  const defaults = useDefaultPassword()
  const site = siteSettingsOf(settings, behavior, host)
  const configured = site.generator
  const options = configured ?? defaults
  const limits = useMemo(
    () => (host && !configured ? passwordLimitsFor(host, null) : null),
    [host, configured],
  )
  // Preserve the preview password across unrelated edits.
  const generator = useMemo(
    () =>
      options && limits
        ? { ...options, length: passwordLength(options, limits) }
        : options,
    [options, limits],
  )
  const target = settings.defaultSaveTarget
  const saveTargets =
    !site.saveTargets.length && target && vaultNames.has(target)
      ? [target]
      : site.saveTargets
  return { effective: { ...site, generator, saveTargets }, limits }
}
