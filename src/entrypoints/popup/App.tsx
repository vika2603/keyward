import {
  type ComponentProps,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react"
import { flushSync } from "react-dom"
import {
  callBackground,
  onVaultsChanged,
  type PopupView,
} from "@/background/api"
import { Announcer } from "@/components/keyward/announcer"
import { useAppearance } from "@/components/keyward/appearance"
import { notifyError } from "@/components/keyward/notify"
import { hasOpenPopupLayer } from "@/components/keyward/open-layer"
import { changePage } from "@/components/keyward/page-transition"
import { Toaster, toast } from "@/components/ui/toast"
import { useWindowWidth } from "@/hooks/use-window-width"
import { t } from "@/lib/i18n"
import { onVaultLock } from "@/lib/popup-session"
import type { Settings } from "@/lib/settings"
import { ConnectView } from "./connect-view"
import {
  BackActionContext,
  OpenOptionsContext,
  openConnectPage,
} from "./header"
import { HttpAuthView } from "./http-auth-view"
import type { ItemAndToolProps } from "./item-and-tool-view"
import {
  type ItemScreens,
  loadedItemScreens,
  loadItemScreens,
} from "./item-screens"
import { loadReopenableCache, showsLockedVault } from "./locked-vault"
import { type GroupFilter, scopedFilters } from "./main/account-filters"
import { OpenPasswordsContext } from "./main/entry-actions"
import {
  clearTabContext,
  type ListPlace,
  listedItemKey,
  newListPlace,
} from "./main/list-place"
import { MainView } from "./main/main-view"
import {
  BrowseLocationContext,
  FolderCreatedContext,
  type GeneratorPreview,
  PanelSelection,
  PreviewContext,
} from "./navigation-context"
import { PanelLayout, SPLIT_WIDTH } from "./panel-layout"
import { PanelPairing } from "./panel-pairing"
import { PanelSettings } from "./panel-settings"
import { PasskeyView } from "./passkey-view"
import {
  fitWindow,
  POPUP_HEIGHT,
  POPUP_WIDTH,
  PopOutContext,
  popOut,
  takePoppedView,
} from "./pop-out"
import { RetryLoad } from "./retry-load"
import {
  isPoppedOut,
  isSidePanel,
  isToolbarPopup,
  onPanelPageChange,
} from "./surface"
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

// Only the toolbar popup consumes a shortcut, pairing or authentication request.
const initialView = (async () => {
  if (isSidePanel) return null
  if (isPoppedOut) return takePoppedView()
  const view = await callBackground("popup.takeView", null).catch(
    (): PopupView => ({ name: "main" }),
  )
  return { view }
})()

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

function CurrentView(props: {
  view: View
  onNavigate: (view: View) => void
  density: Settings["density"]
  query: string
  onQuery: (query: string) => void
  onOpenPasswords: (site?: string) => Promise<void>
  listPlace: ListPlace
}) {
  const { view, onNavigate, listPlace } = props
  const back = () => {
    const parent = parentViewOf(view)
    if (parent) onNavigate(parent)
  }
  // Told here at once, as the background's own signal can arrive after the list shows again.
  const forgetLists = () => {
    delete listPlace.loaded
    listPlace.revision = (listPlace.revision ?? 0) + 1
  }
  switch (view.name) {
    case "main":
      return (
        <OpenPasswordsContext value={props.onOpenPasswords}>
          <MainView
            focusSearch={view.focusSearch}
            density={props.density}
            query={props.query}
            onQuery={props.onQuery}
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
            if (isSidePanel && listPlace.tab !== "all")
              listPlace.tab = view.kind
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
            onOpenPasswords={props.onOpenPasswords}
          />
        </FolderCreatedContext>
      )
  }
}

/** Keep the list mounted while switching items. Forms retain their own uninterrupted view. */
function PanelViews(props: ComponentProps<typeof CurrentView>) {
  const { view, onNavigate, listPlace } = props
  const width = useWindowWidth()
  const wide = width >= SPLIT_WIDTH
  const detail =
    view.name === "note" ||
    (view.name === "detail" && !view.fromCheckup && !view.fromRecent)
  useEffect(
    () =>
      onPanelPageChange(() => {
        clearTabContext(listPlace)
        if (detail) onNavigate({ name: "main" })
      }),
    [detail, listPlace, onNavigate],
  )
  if (view.name === "connect") return <CurrentView {...props} />
  if (!detail && view.name !== "main")
    return (
      <div className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col">
        <CurrentView {...props} />
      </div>
    )

  const split = wide && detail
  const key = detail
    ? listedItemKey(
        view.vault.id,
        view.name === "note" ? view.note.id : view.login.id,
      )
    : null
  return (
    <PanelSelection value={split ? key : null}>
      <PanelLayout
        width={width}
        detail={detail && <CurrentView {...props} key={key} />}
        onClose={() => onNavigate({ name: "main" })}
      >
        {(wide || !detail) && (
          <CurrentView
            key={listPlace.revision}
            {...props}
            view={view.name === "main" ? view : { name: "main" }}
          />
        )}
      </PanelLayout>
    </PanelSelection>
  )
}

function PanelWorkspace(props: ComponentProps<typeof CurrentView>) {
  const [settings, setSettings] = useState<{
    hash: string
    visible: boolean
  } | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (settings) return
    opener.current?.focus({ preventScroll: true })
    opener.current = null
  }, [settings])

  const open = (hash = "vaults") => {
    if (
      props.view.name === "main" &&
      document.activeElement instanceof HTMLElement
    )
      opener.current = document.activeElement
    // Leave the detail before opening settings so a return never reopens a secret.
    if (props.view.name === "detail" || props.view.name === "note")
      props.onNavigate({ name: "main" })
    setSettings({ hash, visible: false })
  }
  const reveal = () => {
    if (!settings || settings.visible) return
    changePage(() =>
      setSettings((current) =>
        current === settings ? { ...settings, visible: true } : current,
      ),
    )
  }
  return (
    <OpenOptionsContext value={open}>
      <PanelPairing
        alreadyPairing={
          settings === null &&
          props.view.name === "connect" &&
          props.view.kind === "apple"
        }
      >
        {/* Keep the live list and its scroll position. Never park an open item or form behind settings. */}
        {(!settings?.visible || props.view.name === "main") && (
          <div
            className="flex min-h-0 flex-1 flex-col"
            style={{ opacity: settings?.visible ? 0 : 1 }}
            inert={settings !== null}
          >
            <PanelViews {...props} />
          </div>
        )}
        {settings && (
          <PanelSettings
            key={settings.hash}
            hash={settings.hash}
            visible={settings.visible}
            onReady={reveal}
            onBack={() => {
              if (settings.visible) changePage(() => setSettings(null), "back")
              else setSettings(null)
            }}
          />
        )}
      </PanelPairing>
    </OpenOptionsContext>
  )
}

const Workspace = isSidePanel ? PanelWorkspace : CurrentView

export function App() {
  const { language, density } = useAppearance()
  const [view, setView] = useReducer(
    (_previous: View | null, next: View) => compactView(next),
    null,
  )
  // A cold tool bundle must not replace the list with an empty screen. Urgent
  // exits (locks, edits and requests from the browser) still commit directly.
  const listPlace = useRef(newListPlace())
  const navigation = useRef(0)
  const navigate = useCallback(
    (next: View) => {
      const request = ++navigation.current
      const wide = isSidePanel && window.innerWidth >= SPLIT_WIDTH
      const split = wide && (next.name === "detail" || next.name === "note")
      const back =
        next.name === "main" &&
        (view?.name === "generator" ||
          view?.name === "recent" ||
          (!wide &&
            !!listPlace.current.loaded &&
            (view?.name === "detail" || view?.name === "note")))
      if (
        split ||
        (!back && view?.name !== "main") ||
        next.name === view?.name
      ) {
        setView(next)
        return
      }
      const task = next.name === "connect"
      const motion = back ? "back" : "forward"
      const show = () => {
        if (request !== navigation.current) return
        changePage(
          () => {
            if (request === navigation.current) setView(next)
          },
          task ? "task" : motion,
        )
      }
      if (!back && !task && !loadedItemScreens())
        void loadItemScreens().then(show, notifyError)
      else show()
    },
    [view],
  )
  /** The main view's search, kept while a found login's details are open. */
  const [query, setQuery] = useState("")
  const browseLocation = (filter: Partial<GroupFilter>) => {
    if (view?.name !== "detail" && view?.name !== "note") return
    const place = listPlace.current
    place.revision = (place.revision ?? 0) + 1
    place.tab = "bitwarden"
    place.itemFilter = "all"
    place.groupFilters = scopedFilters(view.vault.id, filter)
    place.scrollTop = 0
    place.openedItem = null
    delete place.openedBranch
    clearTabContext(place)
    delete place.tabScroll?.bitwarden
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
        isToolbarPopup && start.view.name === "main" && !start.view.fresh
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
    if (!isSidePanel) void fitWindow().catch(() => {})
  }, [])

  useEffect(() => {
    if (!view || !isToolbarPopup) return
    void saveNavigationState(view, query, listPlace.current)
  }, [view, query])

  useEffect(() => {
    const onScrollOrHide = () => {
      if (!view || !isToolbarPopup) return
      void saveNavigationState(view, query, listPlace.current)
    }
    window.addEventListener("pagehide", onScrollOrHide)
    return () => window.removeEventListener("pagehide", onScrollOrHide)
  }, [view, query])

  const locked = useEffectEvent((vaultId: string) => {
    navigation.current++
    document.activeViewTransition?.skipTransition()
    delete listPlace.current.loaded
    clearTabContext(listPlace.current)
    toast.close()
    if (view && "vault" in view && view.vault.id === vaultId) {
      setQuery("")
      setView({ name: "main" })
      void clearViewCache()
    }
  })
  useEffect(() => {
    const stopLock = onVaultLock(locked)
    const stopRefresh = onVaultsChanged(() => {
      delete listPlace.current.loaded
    }, "loginTools")
    return () => {
      stopLock()
      stopRefresh()
    }
  }, [])

  // Account removal can invalidate the open item without a lock announcement.
  useEffect(() => {
    if (!view || !("vault" in view)) return
    let active = true
    const stop = onVaultsChanged(() => {
      void showsLockedVault(view).then((unavailable) => {
        if (active && unavailable) locked(view.vault.id)
      })
    })
    return () => {
      active = false
      stop()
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
      navigate(parent)
    }
    addEventListener("keydown", onKey)
    return () => removeEventListener("keydown", onKey)
  }, [view, navigate])

  const openPasswords = async (site?: string) => {
    if (site && !isSidePanel) {
      const main: View = { name: "main" }
      const place = newListPlace()
      place.tab = "apple"
      // Passwords can close the popup as it takes focus; both the live view and cache must be ready.
      flushSync(() => {
        listPlace.current = place
        setQuery(site)
        setView(main)
      })
      if (isToolbarPopup) await saveNavigationState(main, site, place)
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
          !isToolbarPopup || !view || VIEW_RULES[view.name].staysInPopup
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
        {/* Only the toolbar popup needs fixed dimensions. */}
        <div
          data-page=""
          data-item-open={
            view?.name === "detail" || view?.name === "note" || undefined
          }
          className={
            isToolbarPopup
              ? "flex flex-col"
              : "relative flex h-dvh w-full flex-col"
          }
          style={
            isToolbarPopup
              ? { width: POPUP_WIDTH, height: POPUP_HEIGHT }
              : undefined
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
                  <Workspace
                    view={view}
                    onNavigate={navigate}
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
