import type { GeneratorOptions } from "@/lib/generator"
import { sessionMap } from "./session-map"

/** A generated password stays reusable on the same tab and site for this long. */
const GENERATED_TTL_MS = 10 * 60_000

interface RememberedGenerated {
  site: string
  /** Origin and pathname of the page where the password was generated or filled. */
  pageKey: string
  password: string
  /** Whether the password has actually been filled into a field on the page. */
  filled: boolean
  /** The options used for a suggestion that has not been filled yet. */
  preview?: {
    options: GeneratorOptions
    hasSiteRule: boolean
    /** Saving this exact rule must not change the password already on screen. */
    offeredRule?: GeneratorOptions | null
    fieldRules: string | null
  }
  at: number
}

const generated = sessionMap<RememberedGenerated>("session:save.generated")

export function pageKeyOf(page: URL): string {
  return `${page.origin}${page.pathname}`
}

/** Caches a generated password for this tab and site so confirm-password fields reuse it. */
export function rememberGenerated(
  tabId: number,
  site: string,
  page: URL,
  password: string,
  filled: boolean,
  preview?: RememberedGenerated["preview"],
): Promise<void> {
  return generated.update(tabId, (previous) => {
    const keepFilled =
      filled ||
      (previous?.site === site &&
        previous.password === password &&
        previous.filled)
    return {
      site,
      pageKey: pageKeyOf(page),
      password,
      filled: keepFilled,
      preview,
      at: Date.now(),
    }
  })
}

/** The password generated in the tab for `site` within ten minutes; null after that or for another site. */
export async function recallGenerated(
  tabId: number,
  site: string,
): Promise<RememberedGenerated | null> {
  const entry = await generated.get(tabId)
  if (!entry || entry.site !== site || Date.now() - entry.at > GENERATED_TTL_MS)
    return null
  return entry
}

export function forgetGenerated(tabId: number): Promise<void> {
  return generated.remove(tabId)
}
