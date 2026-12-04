import { useEffect, useId, useRef, useState } from "react"
import type { BackgroundApi, FieldKind, VaultView } from "@/background/api"
import { AnnounceOnce } from "@/components/keyward/announcer"
import { useAppearance } from "@/components/keyward/appearance"
import { openConnectPasswords } from "@/components/keyward/connect-passwords"
import { errorCodeOf, errorMessage } from "@/components/keyward/errors"
import { useLanguage } from "@/components/keyward/language"
import { FADE_IN, LoginListSkeleton } from "@/components/keyward/loading"
import {
  callOverlay,
  useClickGuard,
  useFieldQuery,
  useReportHeight,
} from "@/components/keyward/overlay-frame"
import {
  OverlayNotice,
  useOverlayNotice,
} from "@/components/keyward/overlay-notice"
import { useReplaceableRequest } from "@/components/keyward/replaceable-request"
import { confirmsWithSystem } from "@/components/keyward/vault-traits"
import { t } from "@/lib/i18n"
import { vaultsToOffer } from "@/lib/offered-vaults"
import { cn } from "@/lib/utils"
import { MenuCard } from "./menu-card"
import {
  vaultOfLogin,
  vaultsMatchingFilter,
  vaultsWithUsernames,
} from "./menu-filter"
import { menuRows, useMenuKeyboard } from "./menu-keyboard"
import {
  EmbeddedFrameNotice,
  InsecureHttpConfirm,
  MenuFilterBar,
  MenuMessage,
  NewLoginRow,
  PasskeyMenuSection,
  PasswordSuggestionRow,
} from "./menu-sections"
import { VaultSection } from "./vault-section"

/** Show a quick filter box once the menu lists at least this many logins. */
const FILTER_THRESHOLD = 5

/** The busy markers of the suggested password's and the passkey's rows; login IDs never take this form. */
const SUGGESTION_ID = "\nsuggestion"
const PASSKEY_ID = "\npasskey"

type MenuState = BackgroundApi["menu.state"]["result"]

/**
 * The menu under a login field. It runs inside the web page as a frame of the extension and gets
 * everything from the background, which only answers the frame that belongs to the open menu.
 */
export function App() {
  const density = useAppearance()
  const language = useLanguage()
  const card = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<MenuState | null>(null)
  const [filter, setFilter] = useState("")
  const fieldQuery = useFieldQuery().trim()
  const [busy, setBusy] = useState<string | null>(null)
  const requests = useReplaceableRequest()
  const [pendingInsecure, setPendingInsecure] = useState<{
    vaultId: string
    loginId: string
  } | null>(null)
  const {
    notice,
    show: showNotice,
    dismiss: dismissNotice,
  } = useOverlayNotice()
  const ids = useId()

  // The frame shows placeholder rows while the logins load, so it opens at once.
  useReportHeight(
    card,
    language !== null,
    (height) => void callOverlay("menu.resize", { height }).catch(() => {}),
  )

  const ready = state !== null && language !== null
  const clickCounts = useClickGuard(card, ready)
  useMenuKeyboard(card, ready)

  useEffect(() => {
    callOverlay("menu.state", {}).then(setState, (error) => {
      setState({ host: "", kind: "login", vaults: [] })
      showNotice(errorMessage(error))
    })
  }, [showNotice])

  /** Runs a fill after a click the page could not have faked; `id` marks the row as busy. */
  const run = async (id: string, task: () => Promise<unknown>) => {
    if (!clickCounts()) {
      showNotice(t("overlay.menu.guard"))
      return
    }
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
      const { suggestion } = await callOverlay("menu.regenerateSuggestion", {})
      setState((current) => (current ? { ...current, suggestion } : current))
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
  const allVaults = state?.vaults ?? []
  const anyReady = allVaults.some((vault) => vault.status === "ready")
  const offeredVaults = vaultsToOffer(allVaults)
  const totalLogins = offeredVaults.reduce(
    (sum, vault) => sum + (vault.status === "ready" ? vault.logins.length : 0),
    0,
  )
  // While the user types into the field, the menu lists only the logins whose username matches and
  // hides altogether when none does.
  const typed = fieldQuery !== ""
  const showFilter = !typed && totalLogins >= FILTER_THRESHOLD
  const activeFilter = showFilter ? filter.trim() : ""
  let shownVaults = offeredVaults
  if (typed) shownVaults = vaultsWithUsernames(offeredVaults, fieldQuery)
  else if (activeFilter)
    shownVaults = vaultsMatchingFilter(offeredVaults, activeFilter)
  const hidden =
    typed && !pendingInsecure && (state === null || !shownVaults.length)
  const compact = density === "compact"
  const suggestion = typed ? undefined : state?.suggestion
  // A lone list of logins needs no heading saying where they come from.
  const headed = shownVaults.length > 1 || Boolean(suggestion)
  const isEmpty =
    !typed && !activeFilter && !shownVaults.length && !notice && !suggestion
  const noFilterMatches = Boolean(activeFilter) && !shownVaults.length
  // Only a code is waited for here: a Passwords login closes the menu with its user name before
  // Touch ID is asked for.
  const busyVault = busy === null ? undefined : vaultOfLogin(shownVaults, busy)
  const waitsForTouchId =
    state?.kind === "code" &&
    busyVault !== undefined &&
    confirmsWithSystem(busyVault)
  const listing = state !== null && !pendingInsecure
  // A vault that failed to load lists no rows, whatever logins it still holds.
  const listedLogins = shownVaults
    .filter((vault) => vault.status === "ready" && !vault.error)
    .reduce((sum, vault) => sum + vault.logins.length, 0)
  const status =
    listing && !hidden
      ? statusOf(state.kind, state.host, listedLogins, isEmpty)
      : ""

  return (
    <MenuCard
      cardRef={card}
      hidden={hidden}
      header={
        listing && (
          <div className={FADE_IN}>
            {state.embeddedInHost && (
              <EmbeddedFrameNotice host={state.embeddedInHost} />
            )}
            {showFilter && (
              <MenuFilterBar
                value={filter}
                onChange={setFilter}
                onFocusFirstRow={() => menuRows(card.current)[0]?.focus()}
                onChooseFirstRow={() => menuRows(card.current)[0]?.click()}
              />
            )}
          </div>
        )
      }
      footer={
        <>
          <AnnounceOnce text={status} />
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
      {state === null && !typed && (
        <LoginListSkeleton compact={compact} heading={false} />
      )}
      {state !== null && pendingInsecure && (
        <InsecureHttpConfirm
          host={state.host}
          disabled={busy !== null}
          onCancel={() => setPendingInsecure(null)}
          onConfirm={() =>
            void fill(pendingInsecure.vaultId, pendingInsecure.loginId, true)
          }
        />
      )}
      {listing && (
        <div className={cn("flex flex-col", FADE_IN)}>
          {noFilterMatches && (
            <MenuMessage>{t("overlay.menu.noFilterMatches")}</MenuMessage>
          )}
          {suggestion && (
            <PasswordSuggestionRow
              suggestion={suggestion}
              compact={compact}
              disabled={busy !== null}
              busy={busy === SUGGESTION_ID}
              onFill={() => void fillSuggestion()}
              onRegenerate={() => void regenerateSuggestion()}
            />
          )}
          {isEmpty && (
            <MenuMessage>
              {state.kind === "code"
                ? t("overlay.menu.noCodes", { host: state.host })
                : t("overlay.menu.noLogins", { host: state.host })}
            </MenuMessage>
          )}
          {isEmpty && state.kind === "login" && anyReady && (
            <NewLoginRow onClick={newLogin} />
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
              disabled={busy !== null && !waitsForTouchId}
              onFill={(loginId) => void fill(vault.id, loginId)}
              onConnect={() => connect(vault)}
            />
          ))}
          {state.passkey && !typed && (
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

/**
 * What a screen reader reads as the menu shows: how many logins or codes it lists, or that the site
 * has none. Empty while it lists neither, as when only a vault to unlock shows.
 */
function statusOf(
  kind: FieldKind,
  host: string,
  listedLogins: number,
  isEmpty: boolean,
): string {
  const forCodes = kind === "code"
  if (listedLogins === 1)
    return t(forCodes ? "overlay.menu.oneCode" : "overlay.menu.oneLogin", {
      host,
    })
  if (listedLogins > 1)
    return t(forCodes ? "overlay.menu.codeCount" : "overlay.menu.loginCount", {
      count: listedLogins,
      host,
    })
  if (!isEmpty) return ""
  return t(forCodes ? "overlay.menu.noCodes" : "overlay.menu.noLogins", {
    host,
  })
}

/**
 * Setup runs a Terminal command, so it opens in a tab of its own; pairing and unlocking open the
 * popup on the vault.
 */
function connect(vault: VaultView): void {
  if (!vault.needsSetup) {
    // The background closes the menu as it opens the popup.
    void callOverlay("menu.connect", { vaultId: vault.id }).catch(() => {})
    return
  }
  void openConnectPasswords()
  void callOverlay("menu.close", {}).catch(() => {})
}
