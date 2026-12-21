import { useEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import {
  callBackground,
  type PopupView,
  VAULTS_CHANGED_KEY,
} from "@/background/api"
import { Announcer } from "@/components/keyward/announcer"
import { useAppearance } from "@/components/keyward/appearance"
import { useLanguage } from "@/components/keyward/language"
import { notifyError } from "@/components/keyward/notify"
import { Toaster } from "@/components/ui/toast"
import { t } from "@/lib/i18n"
import type { NoteSummary, VaultInfo } from "@/lib/providers/types"
import type { Settings } from "@/lib/settings"
import { AddView } from "./add-view"
import { CodeSetupView } from "./code-setup-view"
import { ConnectView } from "./connect-view"
import { CredentialsEditView } from "./credentials-edit-view"
import { DetailView } from "./detail/detail-view"
import { BrowseLocationContext } from "./detail/item-detail"
import { NoteView } from "./detail/note-view"
import { PasswordHistoryView } from "./detail/password-history-view"
import { EditView } from "./edit-view"
import { GeneratorView } from "./generator/generator-view"
import {
  type GeneratorPreview,
  PreviewContext,
} from "./generator/use-password-profile"
import { BackActionContext, BackHeader, openConnectPage } from "./header"
import { HistoryView } from "./history-view"
import { HttpAuthView } from "./http-auth-view"
import { loadReopenableCache, showsLockedVault } from "./locked-vault"
import { type GroupFilter, scopedFilters } from "./main/group-filter"
import { OpenPasswordsContext } from "./main/list-menu"
import { type ListPlace, newListPlace } from "./main/list-place"
import { MainView } from "./main/main-view"
import { NoteForm } from "./note-form"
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
import { RecentView } from "./recent-view"
import { SecurityView } from "./security-view"
import { TransferNoteView, TransferView } from "./transfer-view"
import {
  clearViewCache,
  deserializeListPlace,
  itemDraftKey,
  saveNavigationState,
  saveNoteDraft,
} from "./view-cache"
import type { View } from "./views"

/**
 * Views that stay in the popup: their typed input is not handed to the new window, closing the
 * popup ends a pairing in progress, and it leaves a site asking for a login to the browser.
 */
const STAYS_IN_POPUP: ReadonlySet<View["name"]> = new Set([
  "add",
  "edit",
  "editCredentials",
  "transfer",
  "editNote",
  "transferNote",
  "connect",
  "codeSetup",
  "httpAuth",
  "passkey",
])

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

/** A secure note's form, to change it; going back returns to the note. */
function EditNoteView({
  vault,
  note,
  onBack,
}: {
  vault: VaultInfo
  note: NoteSummary
  onBack: () => void
}) {
  /** Leaves without saving: the change is dropped, so the form opens on the saved note again. */
  const leave = async () => {
    await saveNoteDraft(itemDraftKey(vault.id, note.id), null)
    onBack()
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BackHeader
        focusTitle
        title={t("popup.note.editTitle")}
        onBack={() => void leave()}
      />
      <NoteForm
        target={{ mode: "edit", vault, note }}
        onDone={onBack}
        onCancel={onBack}
      />
    </div>
  )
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
  const openPasswords =
    "login" in view && view.vault.kind === "apple"
      ? () => onOpenPasswords(view.login.host)
      : undefined
  switch (view.name) {
    case "main":
      return (
        <OpenPasswordsContext value={onOpenPasswords}>
          <MainView
            density={density}
            query={query}
            onQuery={onQuery}
            place={listPlace}
            onNavigate={onNavigate}
          />
        </OpenPasswordsContext>
      )
    case "add":
      return <AddView onBack={back} {...view} />
    case "detail":
      return (
        <DetailView
          vault={view.vault}
          login={view.login}
          trashed={view.trashed}
          archived={view.archived}
          onBack={back}
          onEdit={() => onNavigate({ ...view, name: "edit" })}
          onTransfer={() =>
            onNavigate({
              ...view,
              name: "transfer",
            })
          }
          onPasswordHistory={() =>
            onNavigate({ ...view, name: "passwordHistory" })
          }
          onEditCredentials={() =>
            onNavigate({
              ...view,
              name: "editCredentials",
            })
          }
          onOpenPasswords={openPasswords}
        />
      )
    case "note":
      return (
        <NoteView
          vault={view.vault}
          note={view.note}
          trashed={view.trashed}
          archived={view.archived}
          onBack={back}
          onEdit={() =>
            onNavigate({ name: "editNote", vault: view.vault, note: view.note })
          }
          onTransfer={() =>
            onNavigate({
              name: "transferNote",
              vault: view.vault,
              note: view.note,
            })
          }
        />
      )
    case "editNote":
      return <EditNoteView vault={view.vault} note={view.note} onBack={back} />
    case "transferNote":
      return (
        <TransferNoteView
          vault={view.vault}
          note={view.note}
          onBack={back}
          onMoved={() => onNavigate({ name: "main" })}
        />
      )
    case "passwordHistory":
      return (
        <PasswordHistoryView
          vault={view.vault}
          login={view.login}
          onBack={back}
        />
      )
    case "edit":
      return <EditView vault={view.vault} login={view.login} onDone={back} />
    case "editCredentials":
      return (
        <CredentialsEditView
          vault={view.vault}
          login={view.login}
          onDone={(login) => onNavigate({ ...view, name: "detail", login })}
          onCancel={back}
          onOpenPasswords={openPasswords}
        />
      )
    case "transfer":
      return (
        <TransferView
          vault={view.vault}
          login={view.login}
          onBack={back}
          onMoved={() => onNavigate({ name: "main" })}
        />
      )
    case "generator":
      return (
        <GeneratorView
          onBack={back}
          onHistory={() => onNavigate({ name: "history" })}
          onUnlock={(vaultId) =>
            onNavigate({
              name: "connect",
              kind: "bitwarden",
              vaultId,
              back: "generator",
            })
          }
        />
      )
    case "recent":
      return <RecentView onBack={back} onNavigate={onNavigate} />
    case "history":
      return <HistoryView onBack={back} />
    case "security":
      return (
        <SecurityView
          onBack={back}
          position={view.position}
          onOpenLogin={(vault, login, fromCheckup) =>
            onNavigate({ name: "detail", vault, login, fromCheckup })
          }
        />
      )
    case "codeSetup":
      return (
        <CodeSetupView
          onBack={back}
          onConnect={(vault) =>
            onNavigate({
              name: "connect",
              kind: vault.kind,
              vaultId: vault.id,
              back: "codeSetup",
            })
          }
        />
      )
    case "connect":
      return (
        <ConnectView
          kind={view.kind}
          vaultId={view.vaultId}
          onDone={view.fromMenu ? () => window.close() : back}
        />
      )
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
    default: {
      const unknown: never = view
      return unknown
    }
  }
}

export function App() {
  const density = useAppearance()
  const language = useLanguage()
  const [view, setView] = useState<View | null>(null)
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
          if (state.foldedFolders)
            listPlace.current.foldedFolders = new Set(state.foldedFolders)
          listPlace.current.openedItem = state.openedItem ?? null
          listPlace.current.openedBranch = state.openedBranch
        }
        setQuery(state.query)
      }
      setView(state.view)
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
          isPoppedOut || !view || STAYS_IN_POPUP.has(view.name)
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
