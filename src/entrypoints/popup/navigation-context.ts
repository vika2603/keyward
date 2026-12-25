import { createContext, type RefObject } from "react"
import type { GeneratorOptions } from "@/lib/generator"
import type { GroupFilter } from "./main/group-filter"

/** Only the options, never a generated secret. Keep a preview across history and window changes. */
export interface GeneratorPreview {
  host: string | null
  base: GeneratorOptions
  draft: GeneratorOptions
}
export const PreviewContext =
  createContext<RefObject<GeneratorPreview | null> | null>(null)

/** Only live Bitwarden items offer shortcuts into the active list. */
export const BrowseLocationContext = createContext<
  ((filter: Partial<GroupFilter>) => void) | null
>(null)

/** Reveal a saved folder in the library, or remember it until the editor closes. */
export const FolderCreatedContext = createContext<
  ((vaultId: string, id: string) => void) | null
>(null)
