import { CheckIcon, PencilIcon, PlusIcon, RefreshCwIcon } from "lucide-react"
import { useState } from "react"
import { callBackground } from "@/background/api"
import { announce } from "@/components/keyward/announcer"
import { BrandIcon, providerName } from "@/components/keyward/brand-icon"
import { ChoiceSelect } from "@/components/keyward/choice-select"
import { openConnectPasswords } from "@/components/keyward/connect-passwords"
import { ActionForm } from "@/components/keyward/form-field"
import { notifyError } from "@/components/keyward/notify"
import {
  type PasswordsAvailability,
  RemovalDetails,
  usePasswordsSupported,
} from "@/components/keyward/passwords-setup"
import * as AlertDialog from "@/components/ui/alert-dialog"
import { Button, ToolButton } from "@/components/ui/button"
import * as Dialog from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { useSettings } from "@/hooks/use-settings"
import {
  COPIED_FEEDBACK_MS,
  useTransientValue,
} from "@/hooks/use-transient-value"
import { currentLanguage, t } from "@/lib/i18n"
import type { AccountSummary } from "@/lib/providers/bitwarden/bitwarden-provider"
import { isCloudServer, serverHost } from "@/lib/providers/bitwarden/server"
import { AUTO_LOCK_MINUTES, type AutoLockMinutes } from "@/lib/settings"
import { cn } from "@/lib/utils"
import { navigate } from "./navigation"
import {
  Option,
  OptionGroup,
  PageHeader,
  SwitchOption,
  useDialogOpening,
} from "./parts"
import { useVaultAccounts } from "./use-vault-accounts"
import { VaultToolsSection } from "./vault-tools"

function lockTimes(): (readonly [AutoLockMinutes | "never", string])[] {
  const labels: Record<AutoLockMinutes, string> = {
    1: t("options.duration.oneMinute"),
    5: t("options.duration.minutes", { count: 5 }),
    15: t("options.duration.minutes", { count: 15 }),
    30: t("options.duration.minutes", { count: 30 }),
    60: t("options.duration.oneHour"),
    240: t("options.duration.hours", { count: 4 }),
  }
  return [
    ...AUTO_LOCK_MINUTES.map((minutes) => [minutes, labels[minutes]] as const),
    ["never", t("options.vaults.autoLock.onQuit")],
  ]
}

function PasswordsSection(props: {
  enabled: boolean
  supported: boolean
  availability: PasswordsAvailability | null
  onEnabledChange: (enabled: boolean) => void
}) {
  const { enabled } = props
  // Only macOS has Passwords; a switch left on elsewhere can still be turned off.
  if (!props.supported && !enabled) return null
  // Passwords is set up before its switch can be turned on.
  const appleNeedsSetup = props.availability === "needsSetup"
  const appleSwitch = (
    <Switch
      aria-label={t("options.vaults.apple.toggle")}
      checked={enabled}
      disabled={props.availability === null && !enabled}
      onCheckedChange={props.onEnabledChange}
    />
  )
  return (
    <OptionGroup
      title={
        <>
          <BrandIcon kind="apple" />
          {providerName("apple")}
        </>
      }
      description={
        appleNeedsSetup
          ? t("options.vaults.apple.notSetUp")
          : t("options.vaults.apple.description")
      }
      action={
        appleNeedsSetup ? (
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              onClick={() => void openConnectPasswords()}
            >
              {t("options.vaults.apple.setUp")}
            </Button>
            {/* On, yet the setup is gone: it can still be turned off. */}
            {enabled && appleSwitch}
          </div>
        ) : (
          appleSwitch
        )
      }
    >
      {/* Folded under the switch, as it is needed about once per Mac. */}
      {props.supported && !appleNeedsSetup && (
        <div className={cn("pb-1", props.availability === null && "invisible")}>
          <RemovalDetails />
        </div>
      )}
    </OptionGroup>
  )
}

export function VaultsPage({
  passwords,
}: {
  passwords: PasswordsAvailability | null
}) {
  const [settings, update] = useSettings()
  const { accounts, looked, load } = useVaultAccounts()
  const [renaming, setRenaming] = useState<AccountSummary | null>(null)
  /** The account whose sign-out waits for confirmation. */
  const [signingOut, setSigningOut] = useState<AccountSummary | null>(null)
  /** The account being synced now. */
  const [syncing, setSyncing] = useState<string | null>(null)
  const [syncedId, showSynced] = useTransientValue<string>(COPIED_FEEDBACK_MS)

  const passwordsSupported = usePasswordsSupported()

  if (!settings || passwordsSupported === null || !looked) return null

  const signOut = async (account: AccountSummary) => {
    try {
      await callBackground("bitwarden.signOut", { accountId: account.id })
    } catch (error) {
      notifyError(error)
    }
    load()
  }

  const syncNow = async (account: AccountSummary) => {
    setSyncing(account.id)
    try {
      await callBackground("bitwarden.sync", { accountId: account.id })
      showSynced(account.id)
      announce(t("options.vaults.bitwarden.syncedNotice"))
    } catch (error) {
      notifyError(error)
    } finally {
      setSyncing(null)
      load()
    }
  }

  return (
    <>
      <PageHeader title={t("options.vaults.title")} />
      <PasswordsSection
        enabled={settings.appleEnabled}
        supported={passwordsSupported}
        availability={passwords}
        onEnabledChange={(appleEnabled) => update({ appleEnabled })}
      />
      <OptionGroup
        title={
          <>
            <BrandIcon kind="bitwarden" />
            {providerName("bitwarden")}
          </>
        }
        description={
          accounts.length
            ? t("options.vaults.bitwarden.signedInDescription")
            : t("options.vaults.bitwarden.signedOutDescription")
        }
        action={
          accounts.length ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate("onboard")}
            >
              <PlusIcon />
              {t("options.vaults.bitwarden.addAccount")}
            </Button>
          ) : (
            <Button size="sm" onClick={() => navigate("onboard")}>
              {t("options.vaults.bitwarden.signIn")}
            </Button>
          )
        }
      >
        {accounts.map((account) => {
          const justSynced = syncedId === account.id && syncing !== account.id
          const syncLabel = justSynced
            ? t("options.vaults.bitwarden.synced")
            : t("options.vaults.bitwarden.syncNow")
          return (
            <Option
              key={account.id}
              className="border-b border-border/60"
              name={account.name || account.email}
              description={accountDetail(account)}
            >
              <fieldset
                className="ml-auto flex gap-1.5"
                aria-label={account.label}
              >
                <ToolButton
                  size="icon"
                  className="data-disabled:pointer-events-none data-disabled:opacity-50"
                  aria-label={syncLabel}
                  title={
                    account.unlocked
                      ? syncLabel
                      : t("options.vaults.bitwarden.syncLocked")
                  }
                  disabled={!account.unlocked || syncing !== null}
                  // Focusable while it syncs, as a BusyButton is, but with its own icon turning.
                  focusableWhenDisabled={syncing === account.id}
                  aria-busy={syncing === account.id || undefined}
                  onClick={() => void syncNow(account)}
                >
                  {justSynced ? (
                    <CheckIcon />
                  ) : (
                    <RefreshCwIcon
                      className={cn(syncing === account.id && "animate-spin")}
                    />
                  )}
                </ToolButton>
                <ToolButton
                  size="icon"
                  actionLabel={t("options.vaults.bitwarden.rename")}
                  onClick={() => setRenaming(account)}
                >
                  <PencilIcon />
                </ToolButton>
                <Button
                  variant="outline"
                  onClick={() => setSigningOut(account)}
                >
                  {t("options.vaults.bitwarden.signOut")}
                </Button>
              </fieldset>
            </Option>
          )
        })}
        {accounts.length > 0 && (
          <Option
            name={t("options.vaults.autoLock.name")}
            description={t("options.vaults.autoLock.description")}
          >
            <ChoiceSelect
              className="@max-[480px]/settings:w-full"
              names={lockTimes()}
              value={settings.autoLockMinutes ?? "never"}
              onChange={(minutes) =>
                update({
                  autoLockMinutes: minutes === "never" ? null : minutes,
                })
              }
              label={t("options.vaults.autoLock.label")}
            />
          </Option>
        )}
        {accounts.length > 0 && (
          <SwitchOption
            name={t("options.vaults.lockOnSystemLock.name")}
            description={
              passwordsSupported
                ? t("options.vaults.lockOnSystemLock.description")
                : t(
                    "options.vaults.lockOnSystemLock.descriptionWithoutPasswords",
                  )
            }
            checked={settings.lockOnSystemLock}
            onCheckedChange={(checked) => update({ lockOnSystemLock: checked })}
          />
        )}
      </OptionGroup>
      {/* Never silently switch the destination of an open migration after a lock. */}
      <VaultToolsSection
        key={JSON.stringify(
          accounts
            .filter((account) => account.unlocked)
            .map((account) => account.id),
        )}
        accounts={accounts}
      />
      <RenameDialog
        account={renaming}
        onClose={() => setRenaming(null)}
        onRenamed={load}
      />
      <SignOutDialog
        account={signingOut}
        onClose={() => setSigningOut(null)}
        onConfirm={(account) => void signOut(account)}
      />
    </>
  )
}

/**
 * Under an account's name: its server, its email address once the account has a name, and when it
 * last synced while it is unlocked.
 */
function accountDetail(account: AccountSummary): string {
  // A self-hosted server keeps its path, which may tell two servers on one host apart.
  const server = isCloudServer(account.server)
    ? serverHost(account.server)
    : account.server.replace(/^https:\/\//, "")
  const parts = account.name ? [account.email, server] : [server]
  if (account.unlocked && account.syncedAt !== undefined) {
    const synced = t("options.vaults.bitwarden.syncedAt", {
      time: syncTime(account.syncedAt),
    })
    // No-break spaces keep the sync time on one line when the account line wraps.
    parts.push(synced.replace(/\s/g, "\u00a0"))
  }
  // A wrapped line takes each dot along with the part after it, rather than ending on a dot.
  return parts.join(" ·\u00a0")
}

/** When a sync happened: the time of day for today's, with the date for an older one. */
function syncTime(syncedAt: number): string {
  const synced = new Date(syncedAt)
  const syncedToday = synced.toDateString() === new Date().toDateString()
  const format: Intl.DateTimeFormatOptions = syncedToday
    ? { timeStyle: "short" }
    : { dateStyle: "medium", timeStyle: "short" }
  return synced.toLocaleString(currentLanguage(), format)
}

function RenameDialog(props: {
  account: AccountSummary | null
  onClose: () => void
  onRenamed: () => void
}) {
  const [name, setName] = useState("")
  const opened = useDialogOpening(props.account, (opening) => {
    setName(opening.name ?? "")
  })

  const save = async () => {
    if (!props.account) return
    try {
      await callBackground("bitwarden.renameAccount", {
        accountId: props.account.id,
        name,
      })
      props.onRenamed()
      props.onClose()
    } catch (error) {
      notifyError(error)
    }
  }

  return (
    <Dialog.Root
      open={props.account !== null}
      onOpenChange={(open) => !open && props.onClose()}
    >
      <Dialog.Content>
        <ActionForm className="flex flex-col gap-4" onSubmit={save}>
          <Dialog.Header>
            <Dialog.Title>
              {t("options.vaults.bitwarden.renameTitle")}
            </Dialog.Title>
            <Dialog.Description>
              {t("options.vaults.bitwarden.renameDescription")}
            </Dialog.Description>
          </Dialog.Header>
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={opened?.email}
            aria-label={t("options.vaults.bitwarden.nameLabel")}
            maxLength={100}
            autoFocus
          />
          <Dialog.Footer>
            <Button type="button" variant="outline" onClick={props.onClose}>
              {t("options.vaults.bitwarden.cancel")}
            </Button>
            <Button type="submit">{t("options.vaults.bitwarden.save")}</Button>
          </Dialog.Footer>
        </ActionForm>
      </Dialog.Content>
    </Dialog.Root>
  )
}

/** Asks before an account signs out, as signing in again needs the master password and second step. */
function SignOutDialog(props: {
  account: AccountSummary | null
  onClose: () => void
  onConfirm: (account: AccountSummary) => void
}) {
  const opened = useDialogOpening(props.account)
  return (
    <AlertDialog.Root
      open={props.account !== null}
      onOpenChange={(open) => !open && props.onClose()}
    >
      <AlertDialog.Content>
        <AlertDialog.Header>
          <AlertDialog.Title>
            {t("options.vaults.bitwarden.signOut")}
          </AlertDialog.Title>
          <AlertDialog.Description>
            {t("options.vaults.bitwarden.signOutConfirm", {
              email: opened?.label ?? "",
            })}
          </AlertDialog.Description>
        </AlertDialog.Header>
        <AlertDialog.Footer>
          <AlertDialog.Cancel>
            {t("options.vaults.bitwarden.cancel")}
          </AlertDialog.Cancel>
          <AlertDialog.Action
            onClick={() => {
              if (props.account) props.onConfirm(props.account)
              props.onClose()
            }}
          >
            {t("options.vaults.bitwarden.signOut")}
          </AlertDialog.Action>
        </AlertDialog.Footer>
      </AlertDialog.Content>
    </AlertDialog.Root>
  )
}
