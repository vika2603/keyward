import { CheckIcon } from "lucide-react"
import { type ReactNode, useState } from "react"
import { callBackground } from "@/background/api"
import { BrandIcon, vaultLabel } from "@/components/keyward/brand-icon"
import { BusyButton } from "@/components/keyward/busy-button"
import { FADE_IN, LoginListSkeleton } from "@/components/keyward/loading"
import { LoginLabel } from "@/components/keyward/login-label"
import { notifyError } from "@/components/keyward/notify"
import { SiteIcon } from "@/components/keyward/site-icon"
import { Button } from "@/components/ui/button"
import { useAction } from "@/hooks/use-action"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { t } from "@/lib/i18n"
import { APPLE_VAULT_ID } from "@/lib/providers/apple/vault-id"
import type { LoginSummary, VaultInfo } from "@/lib/providers/types"
import { cn } from "@/lib/utils"
import { LockedVaultCard } from "./connect-card"
import { BackHeader } from "./header"
import { isPoppedOut } from "./pop-out"

/** A place the key can go: the Passwords app, or a Bitwarden login. */
interface Choice {
  vaultId: string
  loginId?: string
  name: string
}

function choiceId(choice: Choice): string {
  return `${choice.vaultId}\n${choice.loginId ?? ""}`
}

function Group({
  icon,
  title,
  children,
}: {
  icon: ReactNode
  title: string
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="flex items-center gap-1.5 px-1 text-xs font-medium text-muted-foreground">
        {icon}
        <span className="min-w-0 truncate">{title}</span>
      </h2>
      <div className="overflow-hidden rounded-xl border border-border/80 bg-card shadow-2xs">
        {children}
      </div>
    </section>
  )
}

/**
 * Where an authenticator key picked from a page goes: the Passwords app, which asks on the Mac
 * which login gets it, or a Bitwarden login of the site. The key itself stays in the background.
 */
export function CodeSetupView({
  onBack,
  onConnect,
}: {
  onBack: () => void
  /** Pairs or unlocks a vault, then comes back here; the key waits in the background. */
  onConnect: (vault: VaultInfo) => void
}) {
  // Without the key there is nothing to set up here.
  const { data: setup, error: loadError } = useBackgroundQuery(
    "popup.codeSetup",
    null,
    {
      onError: (error) => {
        notifyError(error)
        onBack()
      },
    },
  )
  const { busy, run } = useAction()
  /** The choice whose request runs; its button shows that it is busy. */
  const [runningChoiceId, setRunningChoiceId] = useState<string | null>(null)
  /** The choice waiting for a second click, because it replaces a login's current code. */
  const [confirmingChoiceId, setConfirmingChoiceId] = useState<string | null>(
    null,
  )
  const [done, setDone] = useState<Choice | null>(null)

  const choose = async (choice: Choice, replaces: boolean) => {
    const id = choiceId(choice)
    if (replaces && confirmingChoiceId !== id) {
      setConfirmingChoiceId(id)
      return
    }
    await run(async () => {
      setRunningChoiceId(id)
      try {
        await callBackground("popup.setUpCode", {
          vaultId: choice.vaultId,
          loginId: choice.loginId,
        })
        setDone(choice)
      } finally {
        setRunningChoiceId(null)
      }
    })
    setConfirmingChoiceId(null)
  }

  const loginRow = (vaultId: string, login: LoginSummary) => {
    const choice = {
      vaultId,
      loginId: login.id,
      name: login.username || login.title,
    }
    const id = choiceId(choice)
    const replaces = login.hasCode === true
    return (
      <div
        key={login.id}
        className="flex flex-col gap-1 border-t px-2 py-1.5 first:border-t-0"
      >
        <div className="flex min-h-10 items-center gap-2.5">
          <SiteIcon host={login.host} text={login.title} />
          <LoginLabel
            primary={login.username}
            detail={replaces ? t("popup.codeSetup.hasCode") : login.title}
            compact={false}
          />
          <BusyButton
            size="sm"
            variant={confirmingChoiceId === id ? "destructive" : "outline"}
            busy={runningChoiceId === id}
            disabled={busy}
            onClick={() => void choose(choice, replaces)}
            onBlur={() =>
              setConfirmingChoiceId((current) =>
                current === id ? null : current,
              )
            }
            onKeyDown={(event) => {
              if (confirmingChoiceId === id && event.key === "Escape") {
                event.preventDefault()
                setConfirmingChoiceId(null)
              }
            }}
          >
            {choiceLabel(confirmingChoiceId === id, replaces)}
          </BusyButton>
        </div>
        {/* Lined up with the login's name: past the icon (size-8) and the gap after it (2.5). */}
        {confirmingChoiceId === id && (
          <p className="pb-1 pl-10.5 text-xs text-muted-foreground">
            {t("popup.codeSetup.replaceHint")}
          </p>
        )}
      </div>
    )
  }

  const appleChoice: Choice = {
    vaultId: setup?.appVaultIds?.[0] ?? APPLE_VAULT_ID,
    name: t("common.applePasswords"),
  }
  const label = [setup?.issuer, setup?.account].filter(Boolean).join(" · ")
  const empty = setup !== null && !setup.apple && setup.vaults.length === 0

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BackHeader
        focusTitle
        title={t("popup.codeSetup.title")}
        onBack={onBack}
      />
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-canvas p-3">
        {setup && (
          <div className={cn("flex items-center gap-3 px-1", FADE_IN)}>
            <SiteIcon
              host={setup.host}
              text={setup.issuer ?? setup.host}
              className="size-10 rounded-lg text-sm"
            />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate text-sm font-medium">
                {label || setup.host}
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {t("popup.codeSetup.from", { host: setup.host })}
              </span>
            </div>
          </div>
        )}
        {!setup && !loadError && (
          <LoginListSkeleton compact={false} heading={false} />
        )}
        {done ? (
          <div
            className={cn(
              "flex flex-col items-center gap-3 py-6 text-center",
              FADE_IN,
            )}
          >
            <span className="flex size-10 items-center justify-center rounded-full bg-muted">
              <CheckIcon className="size-5" />
            </span>
            <p className="text-sm">
              {done.vaultId === appleChoice.vaultId
                ? t("popup.codeSetup.appleOpened")
                : t("popup.codeSetup.added", { name: done.name })}
            </p>
            <Button
              variant="outline"
              onClick={() => (isPoppedOut ? onBack() : window.close())}
            >
              {t("popup.codeSetup.done")}
            </Button>
          </div>
        ) : (
          setup && (
            <div className={cn("flex flex-col gap-3", FADE_IN)}>
              {empty && (
                <p className="px-1 text-sm text-muted-foreground">
                  {t("popup.codeSetup.noTarget")}
                </p>
              )}
              {setup.apple && (
                <Group
                  icon={<BrandIcon kind="apple" className="size-3.5" />}
                  title={t("common.applePasswords")}
                >
                  <div className="flex min-h-12 items-center gap-2.5 px-3 py-2">
                    <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                      {t("popup.codeSetup.apple")}
                    </p>
                    <BusyButton
                      size="sm"
                      variant="outline"
                      busy={runningChoiceId === choiceId(appleChoice)}
                      disabled={busy}
                      onClick={() => void choose(appleChoice, false)}
                    >
                      {t("popup.codeSetup.add")}
                    </BusyButton>
                  </div>
                </Group>
              )}
              {setup.vaults.map((vault) => (
                <Group
                  key={vault.id}
                  icon={<BrandIcon kind={vault.kind} className="size-3.5" />}
                  title={vaultLabel(vault)}
                >
                  {vault.logins.length ? (
                    vault.logins.map((login) => loginRow(vault.id, login))
                  ) : (
                    <p className="px-3 py-3 text-xs text-muted-foreground">
                      {t("popup.codeSetup.noLogins", { host: setup.host })}
                    </p>
                  )}
                </Group>
              ))}
              {setup.locked.map((vault) => (
                <LockedVaultCard
                  key={vault.id}
                  vault={vault}
                  onClick={() => onConnect(vault)}
                />
              ))}
            </div>
          )
        )}
      </div>
    </div>
  )
}

/** A choice's button: asking to confirm a replacement, or saying whether it replaces or adds a code. */
function choiceLabel(confirming: boolean, replaces: boolean): string {
  if (confirming) return t("popup.codeSetup.confirmReplace")
  return replaces ? t("popup.codeSetup.replace") : t("popup.codeSetup.add")
}
