import { useEffect, useMemo, useState } from "react"
import {
  defaultGeneratorOptions,
  type GeneratorOptions,
  generatorOptionsItem,
  getGeneratorOptions,
  passwordLength,
} from "@/lib/generator"
import { passwordLimitsFor } from "@/lib/password-rules"

export function useDefaultPassword(enabled = true) {
  const [defaults, setDefaults] = useState<GeneratorOptions | null>(null)
  useEffect(() => {
    if (!enabled) return
    let current = true
    const refresh = () =>
      void getGeneratorOptions()
        .catch(() => defaultGeneratorOptions)
        .then((saved) => {
          if (current) setDefaults(saved)
        })
    const stop = generatorOptionsItem.watch(refresh)
    refresh()
    return () => {
      current = false
      stop()
    }
  }, [enabled])
  return defaults
}

/** The lookup and editor preview the same settings as a page without field-specific limits. */
export function useSitePassword(
  host: string | undefined,
  defaults: GeneratorOptions | null,
  configured: GeneratorOptions | null,
) {
  const options = configured ?? defaults
  const limits = useMemo(
    () => (host && !configured ? passwordLimitsFor(host, null) : null),
    [host, configured],
  )
  const password = useMemo(
    () =>
      options && limits
        ? { ...options, length: passwordLength(options, limits) }
        : options,
    [options, limits],
  )
  return { password, limits }
}
