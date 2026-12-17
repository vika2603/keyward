import { KeyRoundIcon } from "lucide-react"
import { useId, useRef, useState } from "react"
import { callBackground } from "@/background/api"
import { Button } from "@/components/ui/button"
import { useAction } from "@/hooks/use-action"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import type { ErrorCode } from "@/lib/error-codes"
import { t } from "@/lib/i18n"
import { serverHost } from "@/lib/providers/bitwarden/server"
import { cn } from "@/lib/utils"
import { BrandIcon, vaultLabel } from "./brand-icon"
import { BusyButton } from "./busy-button"
import { errorMessage } from "./errors"
import { FormError } from "./form-field"
import { FADE_IN, FieldsSkeleton } from "./loading"
import { notifyError } from "./notify"
import { unlockWithPasskey } from "./passkey-unlock"
import { useReplaceableRequest } from "./replaceable-request"
import { SecretInput } from "./secret-input"
import { VaultSelect } from "./vault-select"

const WRONG_PASSWORD: readonly ErrorCode[] = ["bitwarden.wrongPassword"]

/** Unlocks the account with a passkey set up for vault encryption; nothing when it has none. */
function PasskeyUnlockButton({
  accountId,
  onUnlocked,
}: {
  accountId: string
  onUnlocked: () => void
}) {
  // A background without passkey unlock fails the query, which leaves the button out.
  const { data: request } = useBackgroundQuery("bitwarden.passkeyUnlock", {
    accountId,
  })
  const { busy, run } = useAction()
  if (!request) return null
  const unlock = () =>
    run(async () => {
      if (await unlockWithPasskey(accountId, request)) onUnlocked()
    })
  return (
    <BusyButton
      type="button"
      variant="outline"
      size="lg"
      className="w-full"
      busy={busy}
      icon={<KeyRoundIcon />}
      onClick={() => void unlock()}
    >
      {t("unlock.passkey")}
    </BusyButton>
  )
}

/**
 * Unlocks the account with the master password another vault keeps for it, as a login saved for
 * the account's own sign-in; nothing while no open vault keeps one. Passwords asks for Touch ID
 * first and does not report a prompt the user dismissed, so the button stays active and asks
 * again.
 */
function VaultUnlockButtons({
  accountId,
  onUnlocked,
}: {
  accountId: string
  onUnlocked: () => void
}) {
  // A background without it fails the query, which leaves the buttons out.
  const { data: logins } = useBackgroundQuery(
    "bitwarden.masterPasswordLogins",
    { accountId },
  )
  const requests = useReplaceableRequest()
  if (!logins?.length) return null
  const unlock = async (vaultId: string, loginId: string) => {
    const request = requests.begin()
    if (request === null) return
    try {
      await callBackground("bitwarden.unlockFromVault", {
        accountId,
        vaultId,
        loginId,
      })
      onUnlocked()
    } catch (error) {
      notifyError(error)
    } finally {
      requests.end(request)
    }
  }
  return logins.map((login) => (
    <Button
      key={login.vaultId}
      type="button"
      variant="outline"
      size="lg"
      className="w-full"
      onClick={() => void unlock(login.vaultId, login.loginId)}
    >
      <BrandIcon kind={login.kind} className="size-4 shrink-0" />
      <span className="truncate">
        {t("unlock.fromVault", { vault: vaultLabel(login) })}
      </span>
    </Button>
  ))
}

/**
 * Unlocks signed-in accounts one at a time with their master passwords or passkeys. An unlocked account stays
 * unlocked while another one is chosen.
 */
export function BitwardenUnlock({
  initialAccountId,
  onUnlocked,
  onSignIn,
}: {
  initialAccountId?: string
  onUnlocked: () => void
  onSignIn: () => void
}) {
  const { data: accounts, error: loadError } = useBackgroundQuery(
    "bitwarden.accounts",
    null,
  )
  const [chosenId, setChosenId] = useState(initialAccountId)
  const [password, setPassword] = useState("")
  const [shown, setShown] = useState(false)
  const passwordRef = useRef<HTMLInputElement>(null)
  const messageId = useId()
  const { busy, fieldMessage, setFieldMessage, run } = useAction(WRONG_PASSWORD)

  // Without its accounts the view has nothing else to show, so the error takes the form's place.
  if (!accounts) {
    return loadError ? (
      <FormError className="text-center">{errorMessage(loadError)}</FormError>
    ) : (
      <FieldsSkeleton rows={2} />
    )
  }
  if (!accounts.length) {
    return (
      <div className="flex flex-col items-center gap-4 text-center">
        <div className="flex size-11 items-center justify-center rounded-xl bg-muted">
          <BrandIcon kind="bitwarden" className="size-6" />
        </div>
        <p className="text-sm text-muted-foreground">{t("unlock.noAccount")}</p>
        <Button size="lg" className="w-full" onClick={onSignIn}>
          {t("unlock.signIn")}
        </Button>
      </div>
    )
  }

  // The account asked for, else the first one still locked.
  const account =
    accounts.find((candidate) => candidate.id === chosenId) ??
    accounts.find((candidate) => !candidate.unlocked) ??
    accounts[0]
  const server = account && (
    <AccountServer server={account.server} label={account.label} />
  )
  const unlock = async () => {
    if (!account || busy) return
    if (!password) {
      setFieldMessage(t("unlock.enterPassword"))
      passwordRef.current?.focus()
      return
    }
    const unlocked = await run(() =>
      callBackground("bitwarden.unlock", { accountId: account.id, password }),
    )
    if (!unlocked) {
      passwordRef.current?.focus()
      passwordRef.current?.select()
      return
    }
    setPassword("")
    onUnlocked()
  }

  return (
    <div
      className={cn("flex flex-col items-center gap-4 text-center", FADE_IN)}
    >
      <div className="flex min-w-0 flex-col items-center gap-2">
        <div className="mb-1 flex size-11 items-center justify-center rounded-xl bg-muted">
          <BrandIcon kind="bitwarden" className="size-6" />
        </div>
        <h1 className="text-base font-medium">{t("unlock.title")}</h1>
        {accounts.length === 1 && account && (
          <div className="flex max-w-full flex-col items-center gap-0.5">
            <p className="max-w-full truncate text-sm text-muted-foreground">
              {account.label}
            </p>
            {server}
          </div>
        )}
      </div>
      {accounts.length > 1 && (
        <VaultSelect
          vaults={accounts.map((candidate) => ({
            id: candidate.id,
            kind: "bitwarden",
            label: candidate.label,
            status: candidate.unlocked ? "ready" : "locked",
          }))}
          value={account?.id ?? null}
          onChange={(id) => {
            setChosenId(id)
            setPassword("")
            setShown(false)
            setFieldMessage(null)
          }}
          label={t("unlock.accountLabel")}
        />
      )}
      {accounts.length > 1 && server}
      {account && !account.unlocked && (
        <form
          className="flex w-full flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            void unlock()
          }}
        >
          <SecretInput
            ref={passwordRef}
            shown={shown}
            onShownChange={setShown}
            autoComplete="current-password"
            placeholder={t("unlock.masterPassword")}
            aria-label={t("unlock.masterPassword")}
            aria-invalid={fieldMessage ? true : undefined}
            aria-describedby={fieldMessage ? messageId : undefined}
            autoFocus
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="h-9"
          />
          <FormError id={messageId}>{fieldMessage}</FormError>
          <BusyButton type="submit" size="lg" className="w-full" busy={busy}>
            {busy ? t("unlock.busy") : t("unlock.unlock")}
          </BusyButton>
          <VaultUnlockButtons
            key={`vault:${account.id}`}
            accountId={account.id}
            onUnlocked={() => {
              setPassword("")
              onUnlocked()
            }}
          />
          <PasskeyUnlockButton
            key={account.id}
            accountId={account.id}
            onUnlocked={() => {
              setPassword("")
              onUnlocked()
            }}
          />
        </form>
      )}
      {account?.unlocked && (
        <p className="text-sm text-muted-foreground">
          {t("unlock.alreadyUnlocked")}
        </p>
      )}
    </div>
  )
}

/** Distinguish accounts with the same email without repeating a server already in the label. */
function AccountServer({ server, label }: { server: string; label: string }) {
  const host = serverHost(server)
  if (!host || label.endsWith(host)) return null
  return (
    <p className="max-w-full truncate text-xs text-muted-foreground">
      {t("unlock.server", { host })}
    </p>
  )
}
