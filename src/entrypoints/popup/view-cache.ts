import {
  VIEW_CACHE_KEY,
  VIEW_CACHE_TTL_MS,
  withViewCache,
} from "@/lib/popup-session"
import type {
  EditableLogin,
  EditableNote,
  NewLoginDetails,
} from "@/lib/providers/types"
import { type ListPlace, newListPlace } from "./main/list-place"
import { compactView, type View } from "./views"

export { VIEW_CACHE_TTL_MS }

const CACHEABLE_VIEWS: ReadonlySet<View["name"]> = new Set([
  "main",
  "add",
  "detail",
  "edit",
  "note",
  "editNote",
  "generator",
  "history",
  "passwordHistory",
  "security",
])

export interface SerializedListPlace {
  tab: ListPlace["tab"]
  itemFilter: ListPlace["itemFilter"]
  foldedSiteVaults: string[]
  groupFilters: ListPlace["groupFilters"]
  scrollTop: number
}

interface AddLoginDraft {
  /** Scope the form was opened in, independent of a manually chosen save destination. */
  initialVault?: string
  site: string
  username: string
  password: string
  vaultId: string | null
  folderId: string | null
  details: Omit<NewLoginDetails, "folderId">
  /**
   * The draft's attempt to be saved, so a Save in a popup opened again can find a copy that a Save
   * cut short in an earlier popup stored.
   */
  attempt?: string
}

export interface PopupViewCache {
  savedAt: number
  view: View
  query: string
  place: SerializedListPlace
  addDraft?: AddLoginDraft | null
  editDrafts?: Record<string, EditableLogin>
  noteDrafts?: Record<string, EditableNote>
  newNoteVaultId?: string | null
  newNoteInitialVault?: string
}

/** Names the draft of an existing login or note being edited. */
export function itemDraftKey(vaultId: string, itemId: string): string {
  return `${vaultId}:${itemId}`
}

export function serializeListPlace(place: ListPlace): SerializedListPlace {
  return {
    tab: place.tab,
    itemFilter: place.itemFilter,
    foldedSiteVaults: [...place.foldedSiteVaults],
    groupFilters: place.groupFilters,
    scrollTop: place.scrollTop,
  }
}

export function deserializeListPlace(saved: SerializedListPlace): ListPlace {
  return {
    tab: saved.tab,
    itemFilter: saved.itemFilter,
    foldedSiteVaults: new Set(saved.foldedSiteVaults),
    groupFilters: saved.groupFilters,
    scrollTop: saved.scrollTop,
    openedItem: null,
  }
}

async function readRawCache(): Promise<PopupViewCache | null> {
  try {
    const stored = (await browser.storage.session.get(VIEW_CACHE_KEY))[
      VIEW_CACHE_KEY
    ] as PopupViewCache | undefined
    if (!stored || Date.now() - stored.savedAt >= VIEW_CACHE_TTL_MS) return null
    // Older sessions may contain only drafts, without a saved navigation target.
    stored.view = stored.view ? compactView(stored.view) : { name: "main" }
    return stored
  } catch {
    return null
  }
}

async function writeRawCache(cache: PopupViewCache): Promise<void> {
  try {
    await browser.storage.session.set({
      [VIEW_CACHE_KEY]: { ...cache, savedAt: Date.now() },
    })
  } catch {
    // Session storage failure should never block popup interaction.
  }
}

/** Serialize read-modify-write with cleanup in the worker. Unchanged drafts travel with the view. */
async function changeCache(
  change: (cache: PopupViewCache) => void,
  create: View | null,
): Promise<void> {
  await withViewCache(async () => {
    const previous = await readRawCache()
    if (!previous && !create) return
    const cache: PopupViewCache = previous ?? {
      savedAt: Date.now(),
      view: create ?? { name: "main" },
      query: "",
      place: serializeListPlace(newListPlace()),
    }
    change(cache)
    await writeRawCache(cache)
  })
}

export function loadViewCache(): Promise<PopupViewCache | null> {
  return withViewCache(readRawCache)
}

export async function saveNavigationState(
  view: View,
  query: string,
  place: ListPlace,
): Promise<void> {
  if (!CACHEABLE_VIEWS.has(view.name)) return
  const savedView = compactView(view)
  const savedPlace = serializeListPlace(place)
  await changeCache((cache) => {
    cache.view = savedView
    cache.query = query
    cache.place = savedPlace
  }, savedView)
}

export async function loadAddDraft(): Promise<AddLoginDraft | null> {
  return (await loadViewCache())?.addDraft ?? null
}

export function saveAddDraft(draft: AddLoginDraft | null): Promise<void> {
  return changeCache(
    (cache) => {
      cache.addDraft = draft
    },
    draft ? { name: "add" } : null,
  )
}

export async function loadEditDraft(
  key: string,
): Promise<EditableLogin | null> {
  return (await loadViewCache())?.editDrafts?.[key] ?? null
}

function setDraft<T>(
  drafts: Record<string, T> = {},
  key: string,
  draft: T | null,
): Record<string, T> {
  if (draft) drafts[key] = draft
  else delete drafts[key]
  return drafts
}

export function saveEditDraft(
  key: string,
  draft: EditableLogin | null,
): Promise<void> {
  return changeCache(
    (cache) => {
      cache.editDrafts = setDraft(cache.editDrafts, key, draft)
    },
    draft ? { name: "main" } : null,
  )
}

export async function loadNoteDraft(key: string): Promise<EditableNote | null> {
  return (await loadViewCache())?.noteDrafts?.[key] ?? null
}

export function saveNoteDraft(
  key: string,
  draft: EditableNote | null,
  vaultId?: string | null,
  initialVault?: string,
): Promise<void> {
  return changeCache(
    (cache) => {
      cache.noteDrafts = setDraft(cache.noteDrafts, key, draft)
      if (key === "new") {
        cache.newNoteVaultId = vaultId
        cache.newNoteInitialVault = initialVault
      }
    },
    draft ? { name: "main" } : null,
  )
}

export async function clearViewCache(): Promise<void> {
  await withViewCache(async () => {
    try {
      await browser.storage.session.remove(VIEW_CACHE_KEY)
    } catch {
      // Ignore cleanup errors.
    }
  })
}
