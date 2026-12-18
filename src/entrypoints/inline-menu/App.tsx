import { type RefObject, useEffect, useId, useRef, useState } from "react"
import { AnnounceOnce } from "@/components/keyward/announcer"
import { useAppearance } from "@/components/keyward/appearance"
import { errorCodeOf, errorMessage } from "@/components/keyward/errors"
import { useLanguage } from "@/components/keyward/language"
import {
  callOverlay,
  type OverlayVisibility,
  useClickGuard,
  useFieldQuery,
  useReportHeight,
} from "@/components/keyward/overlay-frame"
import {
  OverlayNotice,
  useOverlayNotice,
} from "@/components/keyward/overlay-notice"
import { useReplaceableRequest } from "@/components/keyward/replaceable-request"
import { t } from "@/lib/i18n"
import { AnnounceFilterResult } from "./filter-announcement"
import { MenuCard } from "./menu-card"
import { menuRows, useMenuKeyboard } from "./menu-keyboard"
import {
  EmbeddedFrameNotice,
  EmptyMenu,
  InsecureHttpConfirm,
  MenuFilterBar,
  MenuMessage,
  PasskeyMenuSection,
  PasswordSuggestionRow,
} from "./menu-sections"
import { menuView } from "./menu-view"
import { useMenuSession } from "./use-menu-session"
import { VaultSection } from "./vault-section"

/** The busy markers of the suggested password's and the passkey's rows; login IDs never take this form. */
const SUGGESTION_ID = "\nsuggestion"
const PASSKEY_ID = "\npasskey"

/**
 * The menu under a login field. It runs inside the web page as a frame of the extension and gets
 * everything from the background, which only answers the frame that belongs to the open menu.
 */
export function App() {
  const density = useAppearance()
  const language = useLanguage()
  const card = useRef<HTMLDivElement>(null)
  const [filter, setFilter] = useState("")
  const fieldQuery = useFieldQuery().trim()
  const [busy, setBusy] = useState<string | null>(null)
  const requests = useReplaceableRequest()
  const { pendingInsecure, setPendingInsecure, cancelInsecure } =
    useHttpConfirmation(card)
  const {
    notice,
    show: showNotice,
    dismiss: dismissNotice,
  } = useOverlayNotice()
  const { state, setState, connect } = useMenuSession(showNotice)
  const ids = useId()

  // Size the frame for its real contents. Most lookups finish before the first paint.
  const slow = useDelayedNotice(state === null, 350)
  useReportHeight(
    card,
    language !== null && (state !== null || slow),
    (height) => void callOverlay("menu.resize", { height }).catch(() => {}),
  )

  const ready = state !== null && language !== null
  const { guardClick, visibility } = useMenuInteraction(card, ready)

  /** Runs a fill after a click the page could not have faked; `id` marks the row as busy. */
  const run = (id: string, task: () => Promise<unknown>) =>
    guardClick(
      () => void runNow(id, task),
      () => showNotice(t("overlay.menu.guard")),
    )
  const runNow = async (id: string, task: () => Promise<unknown>) => {
    const request = requests.begin()
    if (request === null) return
    setBusy(id)
    dismissNotice()
    try {
      await task()
    } catch (error) {
      showNotice(errorMessage(error))
    } finally {
      if (requests.end(request)) setBusy(null)
    }
  }
  const fill = (vaultId: string, loginId: string, confirmInsecure = false) =>
    run(loginId, async () => {
      try {
        await callOverlay("menu.fill", {
          vaultId,
          loginId,
          ...(confirmInsecure ? { confirmInsecure: true } : {}),
        })
        setPendingInsecure(null)
      } catch (error) {
        if (!confirmInsecure && errorCodeOf(error) === "insecureHttp") {
          setPendingInsecure({ vaultId, loginId })
          return
        }
        throw error
      }
    })
  const fillSuggestion = () =>
    run(SUGGESTION_ID, () => callOverlay("menu.fillSuggestion", {}))
  const regenerateSuggestion = () =>
    run(SUGGESTION_ID, async () => {
      const fresh = await callOverlay("menu.regenerateSuggestion", {})
      setState((current) => (current ? { ...current, ...fresh } : current))
    })
  const signInWithPasskey = () =>
    run(PASSKEY_ID, () => callOverlay("menu.usePasskey", {}))
  const signInWithBitwardenPasskey = (
    vaultId: string,
    loginId: string,
    credentialId: string,
  ) =>
    run(`passkey:${credentialId}`, () =>
      callOverlay("menu.signPasskey", { vaultId, loginId, credentialId }),
    )
  const newLogin = () =>
    void callOverlay("menu.newLogin", {}).catch((error) =>
      showNotice(errorMessage(error)),
    )

  if (!language) return null
  const {
    loading,
    hasGuardedActions,
    anyReady,
    showFilter,
    shownVaults,
    hidden,
    suggestion,
    headed,
    isEmpty,
    noFilterMatches,
    offersPasskey,
    waitsForTouchId,
    vaultRowsDisabled,
    status,
  } = menuView({
    state,
    filter,
    fieldQuery,
    busyId: busy,
    confirmingInsecure: pendingInsecure !== null,
    hasNotice: Boolean(notice),
  })
  const compact = density === "compact"
  const listing = state !== null && !pendingInsecure
  // A fresh suggestion has never been used. Keep confirmation passwords
  // masked and pointer actions blocked until the frame has fully settled.
  const preview = listing && visibility === "settling"
  const reveal =
    visibility === "settled" || (preview && !!state.unfilledPreview)
  return (
    <MenuCard
      cardRef={card}
      hidden={hidden}
      placeholder={
        hasGuardedActions &&
        visibility !== "settled" && <WaitingForMenu preview={preview} />
      }
      header={
        // The confirmation sits outside the menu, which holds only rows.
        pendingInsecure && state ? (
          <InsecureHttpConfirm
            host={state.host}
            filling={busy !== null}
            onCancel={cancelInsecure}
            onConfirm={() =>
              void fill(pendingInsecure.vaultId, pendingInsecure.loginId, true)
            }
          />
        ) : (
          listing && (
            <>
              <EmbeddedFrameNotice host={state.embeddedInHost} />
              {/* Keep the suggestion above the filter when more logins arrive. */}
              {suggestion && (
                <div role="menu" className="mx-1.5 py-1.5">
                  <PasswordSuggestionRow
                    suggestion={suggestion}
                    sitePassword={!!state.sitePassword}
                    reveal={reveal}
                    compact={compact}
                    disabled={busy !== null}
                    busy={busy === SUGGESTION_ID}
                    onFill={() => void fillSuggestion()}
                    onRegenerate={() => void regenerateSuggestion()}
                  />
                </div>
              )}
              {suggestion &&
                (shownVaults.length > 0 || offersPasskey || showFilter) && (
                  <div className="mx-1.5 border-t" />
                )}
              <MenuSearch
                card={card}
                showFilter={showFilter}
                filter={filter}
                setFilter={setFilter}
                noFilterMatches={noFilterMatches}
              />
            </>
          )
        )
      }
      footer={
        <>
          <AnnounceOnce text={status} />
          <AnnounceFilterResult
            status={status}
            query={fieldQuery || filter.trim()}
          />
          {waitsForTouchId && (
            <p className="px-3 pb-2 text-xs text-muted-foreground">
              {t("overlay.menu.confirmTouchId")}
            </p>
          )}
          <div className="px-1 pb-1 empty:hidden">
            <OverlayNotice notice={notice} onDismiss={dismissNotice} />
          </div>
        </>
      }
    >
      {loading && slow && <MenuMessage>{t("common.loading")}</MenuMessage>}
      {listing && (isEmpty || shownVaults.length > 0 || offersPasskey) && (
        <div className="flex flex-col">
          {isEmpty && (
            <EmptyMenu
              kind={state.kind}
              host={state.host}
              canAddLogin={anyReady}
              onNewLogin={newLogin}
            />
          )}
          {shownVaults.map((vault) => (
            <VaultSection
              key={vault.id}
              vault={vault}
              kind={state.kind}
              headed={headed}
              headingId={`${ids}-${vault.id}`}
              compact={compact}
              busyId={busy}
              disabled={vaultRowsDisabled}
              onFill={(loginId) => void fill(vault.id, loginId)}
              onConnect={() => connect(vault)}
            />
          ))}
          {offersPasskey && (
            <PasskeyMenuSection
              passkeys={state.passkeys ?? []}
              compact={compact}
              disabled={busy !== null}
              busyId={busy}
              nativeBusy={busy === PASSKEY_ID}
              onSignPasskey={(option) =>
                void signInWithBitwardenPasskey(
                  option.vaultId,
                  option.loginId,
                  option.credentialId,
                )
              }
              onUseNative={() => void signInWithPasskey()}
            />
          )}
        </div>
      )}
    </MenuCard>
  )
}

/** Keyboard selection starts on visibility. Pointer actions need the full settling interval. */
function useMenuInteraction(
  card: RefObject<HTMLDivElement | null>,
  ready: boolean,
) {
  const [visibility, setVisibility] = useState<OverlayVisibility>("hidden")
  // Let the iframe paint at its requested height first. Observing a still-hidden
  // frame costs a full extra visibility sample (100 ms) before the guard starts.
  const [painted, setPainted] = useState(false)
  useEffect(() => {
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setPainted(true))
    })
    return () => cancelAnimationFrame(frame)
  }, [])
  const guardClick = useClickGuard(card, ready && painted, setVisibility)
  useMenuKeyboard(card, ready && visibility !== "hidden")
  return { guardClick, visibility }
}

function useDelayedNotice(waiting: boolean, delay: number) {
  const [delayed, setDelayed] = useState(false)
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setDelayed(true), delay)
    return () => clearTimeout(timer)
  }, [waiting, delay])
  return waiting && delayed
}

/** The transparent click shield stays mounted even when the rows are readable. */
function WaitingForMenu({ preview }: { preview: boolean }) {
  const delayed = useDelayedNotice(true, 1500)
  if (delayed)
    return (
      <p className="px-3 py-1 text-xs text-muted-foreground">
        {t("overlay.menu.guard")}
      </p>
    )
  return preview ? null : <span />
}

interface PendingLogin {
  vaultId: string
  loginId: string
}

function useHttpConfirmation(card: RefObject<HTMLDivElement | null>) {
  const [pendingInsecure, setPendingInsecure] = useState<PendingLogin | null>(
    null,
  )
  /** The login whose row takes the focus back once the rows replace the HTTP confirmation. */
  const refocusLoginId = useRef<string | null>(null)
  useEffect(() => {
    const loginId = refocusLoginId.current
    if (pendingInsecure !== null || loginId === null) return
    refocusLoginId.current = null
    const rows = menuRows(card.current)
    const loginRow = rows.find((row) => row.dataset.loginId === loginId)
    const target = loginRow ?? rows[0]
    target?.focus()
  }, [pendingInsecure, card])
  const cancelInsecure = () => {
    refocusLoginId.current = pendingInsecure?.loginId ?? null
    setPendingInsecure(null)
  }

  return { pendingInsecure, setPendingInsecure, cancelInsecure }
}

// A generated password or an unlock action can precede the matching logins.
function firstMatchingRow(card: HTMLElement | null) {
  return menuRows(card).find(
    (row) => row.dataset.loginId !== undefined && !row.disabled,
  )
}

function MenuSearch({
  card,
  showFilter,
  filter,
  setFilter,
  noFilterMatches,
}: {
  card: RefObject<HTMLDivElement | null>
  showFilter: boolean
  filter: string
  setFilter: (value: string) => void
  noFilterMatches: boolean
}) {
  return (
    <>
      {showFilter && (
        <MenuFilterBar
          value={filter}
          onChange={setFilter}
          onFocusFirstRow={() => firstMatchingRow(card.current)?.focus()}
          onChooseFirstRow={() => firstMatchingRow(card.current)?.click()}
        />
      )}
      {/* Outside the menu, which holds only rows. */}
      {noFilterMatches && (
        <MenuMessage>{t("overlay.menu.noFilterMatches")}</MenuMessage>
      )}
    </>
  )
}
