import { ChevronDownIcon, KeyRoundIcon } from "lucide-react"
import { useEffect, useEffectEvent, useId, useRef, useState } from "react"
import { callBackground } from "@/background/api"
import type { PairableVault } from "@/background/master-password"
import { BusyButton, Button } from "@/components/ui/button"
import * as Menu from "@/components/ui/dropdown-menu"
import { useAction } from "@/hooks/use-action"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import type { ErrorCode } from "@/lib/error-codes"
import { t } from "@/lib/i18n"
import { onVaultLock } from "@/lib/popup-session"
import { serverHost } from "@/lib/providers/bitwarden/server"
import { BrandIcon, vaultLabel } from "./brand-icon"
import { errorMessage } from "./errors"
import { ActionForm, FormError } from "./form-field"
import { FieldsSkeleton } from "./loading"
import { notify, notifyError } from "./notify"
import { unlockWithPasskey } from "./passkey-unlock"
import { useReplaceableRequest } from "./replaceable-request"
import { SecretInput } from "./secret-input"
import { VaultSelect } from "./vault-select"

const WRONG_PASSWORD: readonly ErrorCode[] = ["bitwarden.wrongPassword"]

/** Pairs a vault where the view stands, and tells whether it is paired now or the user left it. */
export type PairVault = (vault: PairableVault) => Promise<boolean>

/** Unlocks the account with a passkey set up for vault encryption; nothing when it has none. */
function PasskeyUnlockButton(props: {
  accountId: string
  onUnlocked: () => void
}) {
  // A background without passkey unlock fails the query, which leaves the button out.
  const { data: request } = useBackgroundQuery("bitwarden.passkeyUnlock", {
    accountId: props.accountId,
  })
  const { busy, run } = useAction()
  if (!request) return null
  const unlock = () =>
    run(async () => {
      if (await unlockWithPasskey(props.accountId, request)) props.onUnlocked()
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
 * the account's own sign-in. An open vault is offered while it keeps one. A vault that lists
 * nothing until it is paired is offered where the view can pair it: whether it keeps one shows
 * only then, and the unlock goes on with it. Passwords asks for Touch ID first and does not report
 * a prompt the user dismissed, so the button stays active and asks again.
 */
function VaultUnlockButtons(props: {
  accountId: string
  onUnlocked: () => void
  onPair?: PairVault
  /** Hears that a vault just paired keeps no login for the account, as its button goes away. */
  onNotKept: () => void
}) {
  // A background without a query fails it, which leaves its buttons out.
  const {
    data: logins,
    pending,
    error: listError,
    reload: reloadLogins,
  } = useBackgroundQuery("bitwarden.masterPasswordLogins", {
    accountId: props.accountId,
  })
  const { data: pairable, reload: reloadPairable } = useBackgroundQuery(
    "bitwarden.pairableMasterPasswordVaults",
    { accountId: props.accountId },
    { enabled: Boolean(props.onPair) },
  )
  const [paired, setPaired] = useState<PairableVault | null>(null)
  const [choosing, setChoosing] = useState<string | null>(null)
  // Passwords can lock while the account is still on screen. Offer pairing again in that case.
  useEffect(() => {
    return onVaultLock((vaultId) => {
      setPaired((vault) => (vault?.vaultId === vaultId ? null : vault))
      setChoosing((id) => (id === vaultId ? null : id))
      reloadLogins()
      reloadPairable()
    })
  }, [reloadLogins, reloadPairable])
  const requests = useReplaceableRequest()
  const unlock = async (vaultId: string, loginId: string) => {
    const request = requests.begin()
    if (request === null) return
    try {
      await callBackground("bitwarden.unlockFromVault", {
        accountId: props.accountId,
        vaultId,
        loginId,
      })
      props.onUnlocked()
    } catch (error) {
      notifyError(error)
    } finally {
      requests.end(request)
    }
  }
  const pairAndUnlock = async (vault: PairableVault) => {
    if (!props.onPair || !(await props.onPair(vault))) return
    setPaired(vault)
    reloadLogins()
    reloadPairable()
  }
  const groups = Map.groupBy(logins ?? [], (login) => login.vaultId)
  // Use the same result for the post-pairing decision and the menu.
  const afterPairing = useEffectEvent((vault: PairableVault) => {
    if (listError) return notifyError(listError)
    const [login, other] = groups.get(vault.vaultId) ?? []
    if (other) setChoosing(vault.vaultId)
    else if (login) void unlock(login.vaultId, login.loginId)
    else {
      notify(t("unlock.notKept", { vault: vaultLabel(vault) }))
      props.onNotKept()
    }
  })
  useEffect(() => {
    if (!paired || pending) return
    setPaired(null)
    afterPairing(paired)
  }, [paired, pending])

  const sources = new Map<string, PairableVault>()
  for (const vault of [...(logins ?? []), ...(pairable ?? [])])
    if (!sources.has(vault.vaultId)) sources.set(vault.vaultId, vault)
  return Array.from(sources, ([id, vault]) => {
    const choices = groups.get(id) ?? []
    const [first, other] = choices
    const activate = () =>
      first ? unlock(id, first.loginId) : pairAndUnlock(vault)
    const button = (
      <Button
        key={id}
        type="button"
        variant="outline"
        size="lg"
        className="w-full"
        onClick={other ? undefined : activate}
      >
        <BrandIcon kind={vault.kind} className="size-4 shrink-0" />
        <span className="truncate">
          {t("unlock.fromVault", { vault: vaultLabel(vault) })}
        </span>
        {other && <ChevronDownIcon className="text-muted-foreground" />}
      </Button>
    )
    if (!other) return button
    return (
      <Menu.Root
        key={id}
        open={choosing === id}
        onOpenChange={(open) => setChoosing(open ? id : null)}
      >
        <Menu.Trigger render={button} />
        <Menu.Content>
          {choices.map(({ loginId, title }) => (
            <Menu.Item key={loginId} onClick={() => void unlock(id, loginId)}>
              <span className="truncate" title={title}>
                {title ?? vaultLabel(vault)}
              </span>
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Root>
    )
  })
}

/**
 * Unlocks signed-in accounts one at a time with their master passwords or passkeys. An unlocked account stays
 * unlocked while another one is chosen.
 */
export function BitwardenUnlock(props: {
  initialAccountId?: string
  onUnlocked: () => void
  onSignIn: () => void
  /** Given by a view that can pair the vaults which may keep an account's master password. */
  onPair?: PairVault
}) {
  const { onUnlocked } = props
  const { data: accounts, error: loadError } = useBackgroundQuery(
    "bitwarden.accounts",
    null,
  )
  const [chosenId, setChosenId] = useState(props.initialAccountId)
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
        <Button size="lg" className="w-full" onClick={props.onSignIn}>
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
    <div className="flex flex-col items-center gap-4 text-center">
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
        <ActionForm className="flex w-full flex-col gap-3" onSubmit={unlock}>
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
            onPair={props.onPair}
            // The master password is what is left to unlock with.
            onNotKept={() => passwordRef.current?.focus()}
          />
          <PasskeyUnlockButton
            key={account.id}
            accountId={account.id}
            onUnlocked={() => {
              setPassword("")
              onUnlocked()
            }}
          />
        </ActionForm>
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
