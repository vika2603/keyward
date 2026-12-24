import { LoaderCircleIcon, TriangleAlertIcon } from "lucide-react"
import { useEffect, useState } from "react"
import {
  type HttpAuthView as Challenge,
  callBackground,
  HTTP_AUTH_PORT,
  type VaultView,
} from "@/background/api"
import { BrandIcon, vaultLabel } from "@/components/keyward/brand-icon"
import { BreakAfterDots } from "@/components/keyward/break-after-dots"
import { BusyButton, busyRowState } from "@/components/keyward/busy-button"
import { FormField } from "@/components/keyward/form-field"
import { rowDetailClass } from "@/components/keyward/login-label"
import { notify, notifyError } from "@/components/keyward/notify"
import { SecretInput } from "@/components/keyward/secret-input"
import { SiteIcon } from "@/components/keyward/site-icon"
import { confirmsWithSystem } from "@/components/keyward/vault-traits"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { t } from "@/lib/i18n"
import { waitsForUser } from "@/lib/offered-vaults"
import type { LoginSummary } from "@/lib/providers/types"
import { cn } from "@/lib/utils"
import { LockedVaultCard } from "./connect-card"
import { closeIfPopup, holdPopupPort } from "./pop-out"

/** Marks the typed login as the one being sent, beside the ids of saved logins. */
const TYPED = "typed"

/**
 * Signs in to a site that asks for a login through the browser's own sign-in dialog, as a router's
 * admin page does, with one of its saved logins or one typed into the form; the browser's dialog
 * stays available.
 */
export function HttpAuthView({
  onConnect,
}: {
  onConnect: (vault: VaultView) => void
}) {
  /** Undefined while it loads, null once the site stopped asking. */
  const [challenge, setChallenge] = useState<Challenge | null>()
  /** The login being read and sent: a saved login's id, or `TYPED`. */
  const [busy, setBusy] = useState<string | null>(null)
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")

  useEffect(() => {
    holdPopupPort(HTTP_AUTH_PORT)
    callBackground("popup.httpAuth", null).then(
      (loaded) => {
        if (loaded?.refusedUsername != null) {
          notify(t("popup.httpAuth.refused"), "error")
          setUsername(loaded.refusedUsername)
        }
        setChallenge(loaded)
      },
      (error) => {
        notifyError(error)
        setChallenge(null)
      },
    )
  }, [])

  const choose = async (vault: VaultView, login: LoginSummary) => {
    if (busy !== null) return
    setBusy(login.id)
    try {
      await callBackground("popup.answerHttpAuth", {
        requestId: challenge?.requestId ?? "",
        vaultId: vault.id,
        loginId: login.id,
      })
      closeIfPopup()
    } catch (error) {
      notifyError(error)
    } finally {
      setBusy(null)
    }
  }

  const signInTyped = async () => {
    setBusy(TYPED)
    try {
      await callBackground("popup.answerTypedHttpAuth", {
        requestId: challenge?.requestId ?? "",
        username,
        password,
      })
      closeIfPopup()
    } catch (error) {
      notifyError(error)
    } finally {
      setBusy(null)
    }
  }

  const leaveToBrowser = () => {
    void callBackground("popup.declineHttpAuth", null)
      .catch(() => {})
      .finally(closeIfPopup)
  }

  if (challenge === undefined) return null
  if (challenge === null)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
        <p className="text-sm text-muted-foreground">
          {t("popup.httpAuth.gone")}
        </p>
        <Button variant="outline" onClick={closeIfPopup}>
          {t("common.close")}
        </Button>
      </div>
    )

  const headed = challenge.vaults.length > 1
  const busyVault = challenge.vaults.find((vault) =>
    vault.logins.some((login) => login.id === busy),
  )
  const refused = challenge.refusedUsername !== null
  const hasSavedLogins = challenge.vaults.some(
    (vault) => vault.logins.length > 0,
  )
  const hasTypedLogin = username !== "" || password !== ""
  const canSignIn = busy === null && hasTypedLogin
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-col gap-2 px-4 pt-6 pb-4">
        <h1 className="text-base leading-6 font-semibold tracking-tight [overflow-wrap:anywhere]">
          <BreakAfterDots
            text={t("popup.httpAuth.title", { host: challenge.host })}
          />
        </h1>
        {!challenge.encrypted && (
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <TriangleAlertIcon
              aria-hidden="true"
              className="mt-px size-3.5 shrink-0"
            />
            {t("popup.httpAuth.unencrypted")}
          </p>
        )}
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 pb-3">
        {challenge.vaults.map((vault) =>
          waitsForUser(vault) ? (
            <LockedVaultCard
              key={vault.id}
              vault={vault}
              onClick={() => onConnect(vault)}
            />
          ) : (
            <section key={vault.id} aria-label={vaultLabel(vault)}>
              {headed && (
                <h2 className="flex items-center gap-1.5 px-2 pt-1 pb-1 text-xs font-medium text-muted-foreground">
                  <BrandIcon kind={vault.kind} className="size-3.5" />
                  <span className="truncate">{vaultLabel(vault)}</span>
                </h2>
              )}
              {vault.status !== "ready" || vault.error ? (
                <p className="px-2 py-1.5 text-xs text-muted-foreground">
                  {vault.status === "ready"
                    ? t("vault.failed")
                    : t("vault.unavailable")}
                </p>
              ) : (
                <div className="flex flex-col gap-0.5">
                  {vault.logins.map((login) => (
                    <button
                      key={login.id}
                      type="button"
                      {...busyRowState(busy, login.id)}
                      onClick={() => void choose(vault, login)}
                      className="group/row flex min-h-12 w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:bg-accent-pressed focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-brand-ink/25 disabled:cursor-wait aria-disabled:cursor-wait"
                    >
                      <SiteIcon
                        host={login.host}
                        text={login.title}
                        className="size-7"
                      />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-sm font-medium">
                          {login.username || t("common.noUsername")}
                        </span>
                        <span
                          className={cn("truncate text-xs", rowDetailClass)}
                        >
                          {login.title}
                        </span>
                      </span>
                      {busy === login.id && (
                        <LoaderCircleIcon className="size-4 shrink-0 animate-spin text-muted-foreground" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </section>
          ),
        )}
        {busyVault && confirmsWithSystem(busyVault) && (
          <p className="px-2 text-xs text-muted-foreground">
            {t("popup.main.confirmTouchId")}
          </p>
        )}
        <form
          className={cn(
            "flex flex-col gap-3",
            challenge.vaults.length > 0 &&
              "mt-1 border-t border-border/70 pt-4",
          )}
          onSubmit={(event) => {
            event.preventDefault()
            if (canSignIn) void signInTyped()
          }}
        >
          <FormField
            label={t("popup.add.username")}
            htmlFor="http-auth-username"
          >
            <Input
              id="http-auth-username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              autoFocus={!hasSavedLogins && !refused}
            />
          </FormField>
          <FormField
            label={t("popup.add.password")}
            htmlFor="http-auth-password"
          >
            <SecretInput
              id="http-auth-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoFocus={refused}
            />
          </FormField>
          <BusyButton
            type="submit"
            busy={busy === TYPED}
            disabled={busy !== null || !hasTypedLogin}
          >
            {t("popup.httpAuth.signIn")}
          </BusyButton>
        </form>
      </div>
      <footer className="border-t border-border/70 px-4 py-3">
        <Button variant="outline" className="w-full" onClick={leaveToBrowser}>
          {t("popup.httpAuth.browserDialog")}
        </Button>
      </footer>
    </div>
  )
}
