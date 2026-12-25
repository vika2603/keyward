import { useEffect, useReducer, useRef, useState } from "react"
import { flushSync } from "react-dom"
import {
  callBackground,
  type PopupView,
  VAULTS_CHANGED_KEY,
} from "@/background/api"
import { Announcer } from "@/components/keyward/announcer"
import { useAppearance } from "@/components/keyward/appearance"
import { notifyError } from "@/components/keyward/notify"
import { Toaster } from "@/components/ui/toast"
import { t } from "@/lib/i18n"
import { onVaultLock } from "@/lib/popup-session"
import type { Settings } from "@/lib/settings"
import { ConnectView } from "./connect-view"
import { BackActionContext, openConnectPage } from "./header"
import { HttpAuthView } from "./http-auth-view"
import type { ItemAndToolProps } from "./item-and-tool-view"
import {
  type ItemScreens,
  loadedItemScreens,
  loadItemScreens,
} from "./item-screens"
import { loadReopenableCache, showsLockedVault } from "./locked-vault"
import { OpenPasswordsContext } from "./main/entry-actions"
import { type GroupFilter, scopedFilters } from "./main/group-filter"
import { type ListPlace, newListPlace } from "./main/list-place"
import { MainView } from "./main/main-view"
import {
  BrowseLocationContext,
  FolderCreatedContext,
  type GeneratorPreview,
  PreviewContext,
} from "./navigation-context"
import { hasOpenPopupLayer } from "./open-layer"
import { PasskeyView } from "./passkey-view"
import {
  fitWindow,
  isPoppedOut,
  POPUP_HEIGHT,
  POPUP_WIDTH,
  PopOutContext,
  popOut,
  takePoppedView,
} from "./pop-out"
import { RetryLoad } from "./retry-load"
import {
  clearViewCache,
  deserializeListPlace,
  saveNavigationState,
} from "./view-cache"
import { compactView, knownView, VIEW_RULES, type View } from "./views"

/** The view that Back and Escape return to from a subview; null on the main view. */
function parentViewOf(view: View): View | null {
  switch (view.name) {
    case "main":
    case "httpAuth":
    case "passkey":
      return null
    case "detail":
      if (view.fromRecent) return { name: "recent" }
      return view.fromCheckup
        ? { name: "security", position: view.fromCheckup }
        : { name: "main" }
    case "add":
    case "note":
    case "recent":
    case "generator":
    case "codeSetup":
    case "security":
      return { name: "main" }
    case "edit":
    case "editCredentials":
    case "transfer":
    case "passwordHistory": {
      const { name: _ignored, ...rest } = view
      return { name: "detail", ...rest }
    }
    case "editNote":
    case "transferNote":
      return { name: "note", vault: view.vault, note: view.note }
    case "history":
      return { name: "generator" }
    case "connect":
      return view.back ? { name: view.back } : { name: "main" }
    default: {
      const unknown: never = view
      return unknown
    }
  }
}

// Requested once per popup: the background hands out a pending view only to the first request. A
// popped-out window opens on the view it was popped out from.
const initialView = isPoppedOut
  ? takePoppedView()
  : callBackground("popup.takeView", null)
      .catch((): PopupView => ({ name: "main" }))
      .then((view) => ({ view }))

function ItemAndToolPage(props: ItemAndToolProps) {
  const [loaded, setLoaded] = useState<ItemScreens | null | undefined>(
    loadedItemScreens,
  )
  useEffect(() => {
    if (loaded !== undefined) return
    let current = true
    void loadItemScreens().then(
      (screens) => {
        if (current) setLoaded(screens)
      },
      (error) => {
        if (!current) return
        notifyError(error)
        setLoaded(null)
      },
    )
    return () => {
      current = false
    }
  }, [loaded])

  if (loaded === null) return <RetryLoad onRetry={() => setLoaded(undefined)} />
  if (!loaded)
    return (
      <span role="status" className="sr-only">
        {t("common.loading")}
      </span>
    )
  return <loaded.ItemAndToolView {...props} />
}

function CurrentView({
  view,
  onNavigate,
  density,
  query,
  onQuery,
  onOpenPasswords,
  listPlace,
}: {
  view: View
  onNavigate: (view: View) => void
  density: Settings["density"]
  query: string
  onQuery: (query: string) => void
  onOpenPasswords: (site?: string) => Promise<void>
  listPlace: ListPlace
}) {
  const back = () => {
    const parent = parentViewOf(view)
    if (parent) onNavigate(parent)
  }
  // Told here at once, as the background's own signal can arrive after the list shows again.
  const forgetLists = () => {
    delete listPlace.loaded
  }
  switch (view.name) {
    case "main":
      return (
        <OpenPasswordsContext value={onOpenPasswords}>
          <MainView
            focusSearch={view.focusSearch}
            density={density}
            query={query}
            onQuery={onQuery}
            place={listPlace}
            onNavigate={onNavigate}
          />
        </OpenPasswordsContext>
      )
    case "connect": {
      const leave = view.fromMenu ? () => window.close() : back
      return (
        <ConnectView
          kind={view.kind}
          vaultId={view.vaultId}
          onBack={leave}
          onDone={() => {
            forgetLists()
            leave()
          }}
        />
      )
    }
    case "httpAuth":
      return (
        <HttpAuthView
          onConnect={(vault) =>
            vault.needsSetup
              ? openConnectPage()
              : onNavigate({
                  name: "connect",
                  kind: vault.kind,
                  vaultId: vault.id,
                  back: "httpAuth",
                })
          }
        />
      )
    case "passkey":
      return (
        <PasskeyView
          onConnect={(vault) =>
            onNavigate({
              name: "connect",
              kind: vault.kind,
              vaultId: vault.id,
              back: "passkey",
            })
          }
        />
      )
    default:
      return (
        <FolderCreatedContext
          value={(vaultId, id) => {
            listPlace.createdFolder = { vaultId, id }
            forgetLists()
          }}
        >
          <ItemAndToolPage
            view={view}
            back={back}
            onChanged={forgetLists}
            onNavigate={onNavigate}
            onOpenPasswords={onOpenPasswords}
          />
        </FolderCreatedContext>
      )
  }
}

export function App() {
  const { language, density } = useAppearance()
  const [view, setView] = useReducer(
    (_previous: View | null, next: View) => compactView(next),
    null,
  )
  /** The main view's search, kept while a found login's details are open. */
  const [query, setQuery] = useState("")
  /** Where the main list was left, kept the same way. */
  const listPlace = useRef(newListPlace())
  const browseLocation = (filter: Partial<GroupFilter>) => {
    if (view?.name !== "detail" && view?.name !== "note") return
    const place = listPlace.current
    place.tab = "bitwarden"
    place.itemFilter = "all"
    place.groupFilters = scopedFilters(view.vault.id, filter)
    place.scrollTop = 0
    place.openedItem = null
    delete place.openedBranch
    if (place.tabScroll) delete place.tabScroll.bitwarden
    setQuery("")
    setView({ name: "main" })
  }
  const preview = useRef<GeneratorPreview | null>(null)
  useEffect(() => {
    if (view?.name === "main") preview.current = null
  }, [view])
  /** The open view's Back action, which Escape runs; null in a view without a Back button. */
  const backAction = useRef<(() => void) | null>(null)

  useEffect(() => {
    void initialView.then(async (resolved) => {
      const start = resolved ?? { view: { name: "main" as const } }
      const cached =
        !isPoppedOut && start.view.name === "main" && !start.view.fresh
          ? await loadReopenableCache()
          : null
      const state = cached ?? start
      if ("place" in state) {
        listPlace.current = deserializeListPlace(state.place)
        if ("preview" in state) {
          preview.current = state.preview ?? null

          if (state.branchOverrides)
            listPlace.current.branchOverrides = new Set(state.branchOverrides)
          listPlace.current.openedItem = state.openedItem ?? null
          listPlace.current.openedBranch = state.openedBranch
        }
        setQuery(state.query)
      }
      setView(knownView(state.view))
    })
    // A window opened in place of the toolbar popup is fitted as well as a popped-out one.
    void fitWindow().catch(() => {})
  }, [])

  useEffect(() => {
    if (!view || isPoppedOut) return
    void saveNavigationState(view, query, listPlace.current)
  }, [view, query])

  useEffect(() => {
    const onScrollOrHide = () => {
      if (!view || isPoppedOut) return
      void saveNavigationState(view, query, listPlace.current)
    }
    window.addEventListener("pagehide", onScrollOrHide)
    return () => window.removeEventListener("pagehide", onScrollOrHide)
  }, [view, query])

  useEffect(() => {
    // The names of a vault that locks while an item is open must not show again on return. A lock
    // is announced on its own first, and some views leave for the list as soon as they hear of it.
    const forgetLists = () => {
      delete listPlace.current.loaded
    }
    const onChanged = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && VAULTS_CHANGED_KEY in changes) forgetLists()
    }
    const stopLockWatch = onVaultLock(forgetLists)
    browser.storage.onChanged.addListener(onChanged)
    return () => {
      stopLockWatch()
      browser.storage.onChanged.removeListener(onChanged)
    }
  }, [])

  useEffect(() => {
    if (!view || !("vault" in view)) return
    let active = true
    // A vault locked from elsewhere, as by the shortcut or auto-lock, takes its open item and drafts
    // with it; the list shows where to unlock it again.
    const leaveIfLocked = (changes: Record<string, unknown>, area: string) => {
      if (area !== "local" || !(VAULTS_CHANGED_KEY in changes)) return
      void showsLockedVault(view).then((locked) => {
        if (!active || !locked) return
        setQuery("")
        setView({ name: "main" })
        void clearViewCache()
      })
    }
    browser.storage.onChanged.addListener(leaveIfLocked)
    return () => {
      active = false
      browser.storage.onChanged.removeListener(leaveIfLocked)
    }
  }, [view])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        hasOpenPopupLayer()
      )
        return
      const back = backAction.current
      if (back) {
        event.preventDefault()
        back()
        return
      }
      const parent = view ? parentViewOf(view) : null
      if (!parent) return
      event.preventDefault()
      setView(parent)
    }
    addEventListener("keydown", onKey)
    return () => removeEventListener("keydown", onKey)
  }, [view])

  const openPasswords = async (site?: string) => {
    if (site) {
      const main: View = { name: "main" }
      const place = newListPlace()
      place.tab = "apple"
      // Passwords can close the popup as it takes focus; both the live view and cache must be ready.
      flushSync(() => {
        listPlace.current = place
        setQuery(site)
        setView(main)
      })
      if (!isPoppedOut) await saveNavigationState(main, site, place)
    }
    await callBackground("apple.openPasswordsApp", { site })
  }

  if (!language) return null
  return (
    // Toasts sit above the Save footer of the form views, and above a dialog's backdrop.
    <Toaster
      closeLabel={t("common.close")}
      viewportClassName="bottom-16 z-[60]"
    >
      <PopOutContext
        value={
          isPoppedOut || !view || VIEW_RULES[view.name].staysInPopup
            ? null
            : () =>
                void popOut(
                  view,
                  query,
                  listPlace.current,
                  preview.current,
                ).catch(notifyError)
        }
      >
        {/* A fixed size in the toolbar popup, and the window's viewport once popped out; every view
            fills it and scrolls its own content. */}
        <div
          className={
            isPoppedOut ? "flex h-dvh w-full flex-col" : "flex flex-col"
          }
          style={
            isPoppedOut
              ? undefined
              : { width: POPUP_WIDTH, height: POPUP_HEIGHT }
          }
        >
          {view && (
            <PreviewContext value={preview}>
              <BackActionContext value={backAction}>
                <BrowseLocationContext
                  value={
                    (view.name === "detail" || view.name === "note") &&
                    !view.trashed &&
                    !view.archived &&
                    view.vault.kind === "bitwarden"
                      ? browseLocation
                      : null
                  }
                >
                  <CurrentView
                    view={view}
                    onNavigate={setView}
                    density={density}
                    query={query}
                    onQuery={setQuery}
                    onOpenPasswords={openPasswords}
                    listPlace={listPlace.current}
                  />
                </BrowseLocationContext>
              </BackActionContext>
            </PreviewContext>
          )}
        </div>
        <Announcer />
      </PopOutContext>
    </Toaster>
  )
}
