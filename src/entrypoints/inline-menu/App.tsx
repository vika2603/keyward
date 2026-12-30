import {
  BookmarkPlusIcon,
  ChevronDownIcon,
  HistoryIcon,
  RefreshCwIcon,
  UsersIcon,
  XIcon,
} from "lucide-react"
import { type RefObject, useEffect, useId, useRef, useState } from "react"
import type { LoginRef } from "@/background/recent-usernames"
import { AnnounceOnce } from "@/components/keyward/announcer"
import { useAppearance } from "@/components/keyward/appearance"
import { errorCodeOf, errorMessage } from "@/components/keyward/errors"
import {
  callOverlay,
  MENU_SETTLE_MS,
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
import { useDelayedNotice } from "@/hooks/use-delayed-notice"
import type { AliasMethod } from "@/lib/email-forwarding"
import { t } from "@/lib/i18n"
import { AliasMenu } from "./alias-menu"
import { AnnounceFilterResult } from "./filter-announcement"
import { MenuCard } from "./menu-card"
import { entryRow, menuRows, useMenuKeyboard } from "./menu-keyboard"
import {
  EmbeddedFrameNotice,
  EmptyMenu,
  GeneratorSuggestionRow,
  InsecureHttpConfirm,
  MenuFilterBar,
  MenuMessage,
  MenuRow,
  PasskeyMenuSection,
  RowAction,
  RowIcon,
  RowWithAction,
} from "./menu-sections"
import { menuView } from "./menu-view"
import { useMenuSession } from "./use-menu-session"
import { VaultSection } from "./vault-section"

/** Clicks refused for longer than this say why; the usual settling is too short to need it. */
const BLOCKED_NOTICE_MS = 1500

/** The busy markers of the suggested password's and the passkey's rows; login IDs never take this form. */
const SUGGESTION_ID = "\nsuggestion"
const PASSKEY_ID = "\npasskey"

/**
 * The menu under a login field. It runs inside the web page as a frame of the extension and gets
 * everything from the background, which only answers the frame that belongs to the open menu.
 */
export function App() {
  const { language, density } = useAppearance()
  const card = useRef<HTMLDivElement>(null)
  const [expandedLogins, setExpandedLogins] = useState(false)
  const [filter, setFilter] = useState("")
  const { value, requested } = useFieldQuery()
  const fieldQuery = value.trim()
  const [busy, setBusy] = useState<string | null>(null)
  const requests = useReplaceableRequest()
  const refreshing = useRef(false)
  const { pendingInsecure, setPendingInsecure, cancelInsecure } =
    useHttpConfirmation(card)
  const {
    notice,
    show: showNotice,
    dismiss: dismissNotice,
  } = useOverlayNotice()
  const { state, setState, connect, refreshingVaultId } =
    useMenuSession(showNotice)
  const ids = useId()

  const slow = useDelayedNotice(requested && state === null, 350)
  const slowRefresh = useDelayedNotice(refreshingVaultId !== null, 350)
  const { guardClick, visibility } = useMenuInteraction(
    card,
    state !== null && language !== null,
    slow && language !== null,
    state?.likeliest,
  )

  /** Runs a fill after a click the page could not have faked; `id` marks the row as busy. */
  const run = (id: string | null, task: () => Promise<unknown>) =>
    guardClick(
      () => void runNow(id, task),
      () => showNotice(t("overlay.menu.guard")),
    )
  const runNow = async (id: string | null, task: () => Promise<unknown>) => {
    // A refresh keeps the current preview and keyboard focus. Do not fill it while its replacement is pending.
    if (refreshing.current) return
    const request = requests.begin()
    if (request === null) return
    refreshing.current = id === null
    setBusy(id)
    dismissNotice()
    try {
      await task()
    } catch (error) {
      showNotice(errorMessage(error))
    } finally {
      if (requests.end(request)) {
        refreshing.current = false
        setBusy(null)
      }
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
    run(SUGGESTION_ID, () =>
      callOverlay(
        "menu.fillSuggestion",
        state?.signupField
          ? {
              preview: state.suggestion,
              service:
                state.emailAction === "setup" ? undefined : state.emailAction,
            }
          : {},
      ),
    )
  const registration = (action: "restore" | "discard") => {
    const started = state?.restore?.started
    if (started === undefined) return
    run(action, async () => {
      await callOverlay("menu.registration", { action, started })
      if (action === "discard")
        setState((current) =>
          current ? { ...current, restore: undefined } : current,
        )
    })
  }
  const emailSettings = () =>
    run("emailSettings", () => callOverlay("menu.emailSettings", {}))
  const regenerateSuggestion = (alias?: AliasMethod) =>
    run(null, async () => {
      if (state?.signupField) {
        const fresh = await callOverlay("menu.state", {
          part: "suggestion",
          alias,
        })
        setState((current) => (current?.host === fresh.host ? fresh : current))
        return
      }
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

  const view = menuView({
    state,
    requested,
    filter,
    expandedLogins,
    fieldQuery,
    busyId: busy,
    confirmingInsecure: pendingInsecure !== null,
    hasNotice: Boolean(notice),
  })
  const settling = view.hasGuardedActions && visibility !== "settled"
  const blocked = useDelayedNotice(settling, BLOCKED_NOTICE_MS)
  const slowCode = useDelayedNotice(view.waitsForCode, 350)

  if (!language) return null
  const {
    loading,
    anyReady,
    showFilter,
    canExpandLogins,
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
  } = view
  const compact = density === "compact"
  const listing = state !== null && !pendingInsecure && !hidden
  // Only fresh suggestions have a readable preview.
  const preview = listing && visibility === "settling"
  const reveal =
    visibility === "settled" || (preview && !!state.unfilledPreview)
  return (
    <MenuCard
      cardRef={card}
      compact={compact}
      hidden={hidden}
      settling={settling}
      onShieldClick={() => {
        if (blocked) showNotice(t("overlay.menu.guard"))
      }}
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
              {state.restore && (
                <div role="menu" className="mx-1.5 border-b py-1.5">
                  <RowWithAction
                    action={
                      <RowAction
                        disabled={busy !== null}
                        aria-label={t("assist.discard")}
                        title={t("assist.discard")}
                        onClick={() => registration("discard")}
                      >
                        <XIcon />
                      </RowAction>
                    }
                  >
                    <MenuRow
                      compact
                      disabled={busy !== null}
                      busy={busy === "restore"}
                      onClick={() => registration("restore")}
                    >
                      <RowIcon>
                        <HistoryIcon />
                      </RowIcon>
                      <span className="truncate text-sm">
                        {state.restore.label
                          ? t("assist.restore", { value: state.restore.label })
                          : t("assist.restorePassword")}
                      </span>
                    </MenuRow>
                  </RowWithAction>
                </div>
              )}
              {state.signupField === "email" &&
                (suggestion || state.emailAction) && (
                  <AliasMenu
                    state={state}
                    busy={busy !== null}
                    filling={busy === SUGGESTION_ID}
                    compact={compact}
                    reveal={reveal}
                    onFill={fillSuggestion}
                    onSelect={regenerateSuggestion}
                    onSettings={emailSettings}
                  />
                )}
              {suggestion && state.signupField !== "email" && (
                <div role="menu" className="mx-1.5 py-1.5">
                  {!state.regenerateOnly && (
                    <GeneratorSuggestionRow
                      field={state.signupField}
                      suggestion={suggestion}
                      sitePassword={!!state.sitePassword}
                      reuse={state.unfilledPreview === false}
                      reveal={reveal}
                      compact={compact}
                      disabled={busy !== null}
                      busy={busy === SUGGESTION_ID}
                      onFill={() => void fillSuggestion()}
                      onRegenerate={() => void regenerateSuggestion()}
                    />
                  )}
                  {state.regenerateOnly && (
                    <MenuRow
                      compact
                      disabled={busy !== null}
                      busy={busy === SUGGESTION_ID}
                      onClick={() => void regenerateSuggestion()}
                    >
                      <RowIcon>
                        <RefreshCwIcon />
                      </RowIcon>
                      <span className="text-sm">
                        {t("overlay.menu.newPassword")}
                      </span>
                    </MenuRow>
                  )}
                  {state.unfilledPreview && state.rememberRule && (
                    <MenuRow
                      compact
                      disabled={busy !== null}
                      busy={busy === "remember"}
                      onClick={() =>
                        run("remember", () =>
                          callOverlay("menu.rememberRule", { suggestion }),
                        )
                      }
                    >
                      <RowIcon>
                        <BookmarkPlusIcon className="text-muted-foreground" />
                      </RowIcon>
                      <span className="text-sm text-muted-foreground">
                        {t(
                          state.rememberRule.symbols
                            ? "overlay.menu.rememberRule"
                            : "overlay.menu.rememberPlain",
                          { length: state.rememberRule.length },
                        )}
                      </span>
                    </MenuRow>
                  )}
                </div>
              )}
              {suggestion &&
                (canExpandLogins ||
                  shownVaults.length > 0 ||
                  offersPasskey ||
                  showFilter) && <div className="mx-1.5 border-t" />}
              {canExpandLogins && (
                <div role="menu" className="mx-1.5 py-1.5">
                  <button
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    aria-expanded={expandedLogins}
                    disabled={busy !== null}
                    onClick={() => {
                      setExpandedLogins(!expandedLogins)
                      setFilter("")
                    }}
                    className="group flex min-h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-sm text-muted-foreground outline-hidden hover:bg-accent hover:text-foreground focus-visible:bg-accent-pressed focus-visible:text-brand-ink"
                  >
                    <RowIcon>
                      <UsersIcon />
                    </RowIcon>
                    {t("overlay.menu.savedLogins")}
                    <ChevronDownIcon className="ml-auto size-4 transition-transform group-aria-expanded:rotate-180" />
                  </button>
                </div>
              )}
              <MenuSearch
                card={card}
                likeliest={state.likeliest}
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
          {slowCode && (
            <p className="px-3 pb-2 text-xs text-muted-foreground">
              {t("overlay.menu.gettingCode")}
            </p>
          )}
          <div className="relative z-20 px-1 pb-1 empty:hidden">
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
              refreshing={slowRefresh && refreshingVaultId === vault.id}
              viewOnly={!!suggestion}
              onChoose={(loginId) => {
                if (!suggestion) return void fill(vault.id, loginId)
                run(loginId, () =>
                  callOverlay("menu.viewLogin", { vaultId: vault.id, loginId }),
                )
              }}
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
  slow: boolean,
  likeliest: LoginRef | undefined,
) {
  const [visibility, setVisibility] = useState<OverlayVisibility>("hidden")
  // Give the host a paint after its resize acknowledgement. Observing before
  // the resize reaches the screen costs an extra visibility sample (100 ms).
  const [sized, setSized] = useState(false)
  useReportHeight(card, ready || slow, (height) => {
    void callOverlay("menu.resize", { height }).then(
      () => {
        if (height > 0 && !sized) requestAnimationFrame(() => setSized(true))
      },
      () => {},
    )
  })
  const guardClick = useClickGuard(
    card,
    ready && sized,
    setVisibility,
    MENU_SETTLE_MS,
  )
  useMenuKeyboard(card, ready && visibility !== "hidden", likeliest)
  return { guardClick, visibility }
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
function matchingRow(
  card: HTMLElement | null,
  likeliest: LoginRef | undefined,
) {
  const loginRows = menuRows(card).filter(
    (row) => row.dataset.loginId !== undefined && !row.disabled,
  )
  return entryRow(loginRows, likeliest)
}

function MenuSearch({
  card,
  likeliest,
  showFilter,
  filter,
  setFilter,
  noFilterMatches,
}: {
  card: RefObject<HTMLDivElement | null>
  likeliest: LoginRef | undefined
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
          onFocusRow={() => matchingRow(card.current, likeliest)?.focus()}
          onChooseRow={() => matchingRow(card.current, likeliest)?.click()}
        />
      )}
      {/* Outside the menu, which holds only rows. */}
      {noFilterMatches && (
        <MenuMessage>{t("overlay.menu.noFilterMatches")}</MenuMessage>
      )}
    </>
  )
}
