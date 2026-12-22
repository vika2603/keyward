import { storage } from "wxt/utils/storage"
import type { GeneratorOptions } from "@/lib/generator"
import { serialQueue } from "@/lib/serial-queue"

/** A generated password stays reusable on the same tab and site for this long. */
const GENERATED_TTL_MS = 10 * 60_000

export interface RememberedGenerated {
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

type GeneratedByTab = Record<string, RememberedGenerated>

const generatedItem = storage.defineItem<GeneratedByTab>(
  "session:save.generated",
  { fallback: {} },
)
const generatedChange = serialQueue()

function changeGenerated(
  change: (entries: GeneratedByTab) => GeneratedByTab,
): Promise<void> {
  return generatedChange(async () =>
    generatedItem.setValue(change(await generatedItem.getValue())),
  )
}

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
  return changeGenerated((entries) => {
    const previous = entries[tabId]
    const keepFilled =
      filled ||
      (previous?.site === site &&
        previous.password === password &&
        previous.filled)
    return {
      ...entries,
      [tabId]: {
        site,
        pageKey: pageKeyOf(page),
        password,
        filled: keepFilled,
        preview,
        at: Date.now(),
      },
    }
  })
}

/** The password generated in the tab for `site` within ten minutes; null after that or for another site. */
export async function recallGenerated(
  tabId: number,
  site: string,
): Promise<RememberedGenerated | null> {
  const entry = (await generatedItem.getValue())[tabId]
  if (!entry || entry.site !== site || Date.now() - entry.at > GENERATED_TTL_MS)
    return null
  return entry
}

export function forgetGenerated(tabId: number): Promise<void> {
  return changeGenerated(({ [tabId]: _forgotten, ...rest }) => rest)
}
