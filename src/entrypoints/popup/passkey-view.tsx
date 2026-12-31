import * as Icons from "lucide-react"
import { useEffect, useState } from "react"
import { callBackground, PASSKEY_PORT } from "@/background/api"
import { BrandIcon } from "@/components/keyward/brand-icon"
import { BreakAfterDots } from "@/components/keyward/break-after-dots"
import { notifyError } from "@/components/keyward/notify"
import { SiteIcon } from "@/components/keyward/site-icon"
import { Button } from "@/components/ui/button"
import { t } from "@/lib/i18n"
import type { PasskeyOption, PasskeyPromptView } from "@/lib/passkeys/types"
import type { VaultInfo } from "@/lib/providers/types"
import { cn } from "@/lib/utils"
import { LockedVaultCard } from "./connect-card"
import { LoginChoice } from "./login-choice"
import { closeIfPopup, holdPopupPort } from "./pop-out"

function accountName(option: PasskeyOption) {
  const { userName, userDisplayName, itemName } = option
  // Some sites use an opaque account ID as the WebAuthn username.
  if (
    userDisplayName &&
    /^(?:[a-f0-9]{24,64}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i.test(
      userName,
    )
  )
    return userDisplayName
  return userName || userDisplayName || itemName
}

/**
 * Modal WebAuthn passkey chooser (`get`) and saver (`create`) for Bitwarden vaults,
 * always providing a one-click fallback to the system / Apple Passwords passkey dialog.
 */
export function PasskeyView({
  onConnect,
}: {
  onConnect: (vault: VaultInfo) => void
}) {
  const [prompt, setPrompt] = useState<PasskeyPromptView | null>()
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    holdPopupPort(PASSKEY_PORT)
    callBackground("popup.passkey", null).then(setPrompt, (error) => {
      notifyError(error)
      setPrompt(null)
    })
  }, [])

  const answer = async (key: string, request: () => Promise<unknown>) => {
    if (busy !== null) return
    setBusy(key)
    try {
      await request()
      closeIfPopup()
    } catch (error) {
      notifyError(error)
    } finally {
      setBusy(null)
    }
  }

  const signWith = (option: PasskeyOption) =>
    answer(option.credentialId, () =>
      callBackground("popup.answerPasskeyGet", {
        vaultId: option.vaultId,
        loginId: option.loginId,
        credentialId: option.credentialId,
      }),
    )

  const saveTo = async (vaultId: string, loginId: string | null) => {
    const key = `${vaultId}:${loginId ?? "new"}`
    return answer(key, () =>
      callBackground("popup.answerPasskeyCreate", { vaultId, loginId }),
    )
  }

  const fallbackToSystem = () => {
    void callBackground("popup.fallbackPasskey", null)
      .catch(() => {})
      .finally(closeIfPopup)
  }

  if (prompt === undefined) return null
  if (prompt === null) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
        <p className="text-sm text-muted-foreground">
          {t("popup.passkey.gone")}
        </p>
        <Button variant="outline" onClick={closeIfPopup}>
          {t("common.close")}
        </Button>
      </div>
    )
  }

  const isCreate = prompt.kind === "create"
  const accountLabel = prompt.userName || prompt.userDisplayName || ""
  const subtitle = accountLabel
    ? t("popup.passkey.createAccountDesc", { account: accountLabel })
    : t("popup.passkey.createDesc")
  const heading = "px-2 text-xs font-medium text-muted-foreground"

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-col gap-1.5 px-6 pt-6 pb-4">
        <div className="flex items-center gap-2">
          <Icons.FingerprintPattern className="size-4 shrink-0 text-muted-foreground" />
          <h1 className="text-base leading-6 font-semibold tracking-tight [overflow-wrap:anywhere]">
            <BreakAfterDots
              text={
                isCreate
                  ? t("popup.passkey.createTitle", { host: prompt.rpId })
                  : t("popup.passkey.getTitle", { host: prompt.rpId })
              }
            />
          </h1>
        </div>
        {isCreate && (
          <p className="text-sm text-muted-foreground">{subtitle}</p>
        )}
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 pb-3">
        {!isCreate && prompt.passkeys.length > 0 && (
          <section
            aria-labelledby="saved-passkeys"
            className="flex flex-col gap-0.5"
          >
            <h2 id="saved-passkeys" className={cn(heading, "mb-1")}>
              {t("popup.passkey.saved")}
            </h2>
            {prompt.passkeys.map((option) => (
              <LoginChoice
                key={`${option.vaultId}:${option.credentialId}`}
                id={option.credentialId}
                running={busy}
                icon={<SiteIcon host={option.rpId} text={option.itemName} />}
                primary={accountName(option)}
                title={option.userName}
                detail={`${option.itemName} · ${option.vaultName}`}
                action={
                  <Icons.KeyRound className="size-4 shrink-0 text-muted-foreground" />
                }
                onChoose={() => void signWith(option)}
              />
            ))}
          </section>
        )}

        {isCreate &&
          prompt.saveTargets.map(({ vault, existingLogins }) => {
            const newKey = `${vault.id}:new`
            return (
              <section
                key={vault.id}
                aria-label={vault.label}
                className="flex flex-col gap-1"
              >
                <h2 className="flex items-center gap-1.5 px-2 pt-1 text-xs font-medium text-muted-foreground">
                  <BrandIcon kind={vault.kind} className="size-3.5" />
                  <span className="truncate">{vault.label}</span>
                </h2>
                <LoginChoice
                  compact
                  id={newKey}
                  running={busy}
                  icon={
                    <span className="flex size-8 shrink-0 items-center justify-center text-muted-foreground">
                      <Icons.Plus className="size-4" />
                    </span>
                  }
                  primary={t("popup.passkey.saveAsNew")}
                  detail={accountLabel || prompt.rpName}
                  onChoose={() => void saveTo(vault.id, null)}
                />
                {existingLogins.map((login) => {
                  const attachKey = `${vault.id}:${login.id}`
                  return (
                    <LoginChoice
                      key={login.id}
                      compact
                      id={attachKey}
                      running={busy}
                      icon={<SiteIcon host={prompt.rpId} text={login.title} />}
                      primary={t("popup.passkey.attachToLogin", {
                        name: login.username || login.title,
                      })}
                      detail={login.title}
                      onChoose={() => void saveTo(vault.id, login.id)}
                    />
                  )
                })}
              </section>
            )
          })}

        {prompt.lockedVaults.length > 0 && (
          <h2
            className={cn(
              heading,
              (prompt.passkeys.length > 0 || prompt.saveTargets.length > 0) &&
                "mt-2 border-t border-border/70 pt-3",
            )}
          >
            {t("popup.passkey.locked")}
          </h2>
        )}
        {prompt.lockedVaults.map((vault) => (
          <LockedVaultCard
            key={vault.id}
            vault={vault}
            onClick={() => onConnect(vault)}
          />
        ))}
      </div>

      <footer className="border-t border-border/70 px-4 py-3">
        <Button
          variant="outline"
          className="h-auto w-full justify-start gap-2.5 py-2 text-left"
          disabled={busy !== null}
          onClick={fallbackToSystem}
        >
          {prompt.offersPasswords ? (
            <BrandIcon kind="apple" className="size-5" />
          ) : (
            <Icons.Monitor className="size-4 text-muted-foreground" />
          )}
          <span className="flex min-w-0 flex-1 flex-col">
            <span>{t("popup.passkey.useSystem")}</span>
            {prompt.offersPasswords && (
              <span className="text-xs font-normal text-muted-foreground">
                {t("popup.passkey.systemOptions")}
              </span>
            )}
          </span>
          <Icons.ChevronRight className="size-4 text-muted-foreground" />
        </Button>
      </footer>
    </div>
  )
}
