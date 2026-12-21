import { CheckIcon, PencilIcon, PlusIcon, RefreshCwIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { callBackground, VAULTS_CHANGED_KEY } from "@/background/api"
import { announce } from "@/components/keyward/announcer"
import { BrandIcon, providerName } from "@/components/keyward/brand-icon"
import { configuredVaults } from "@/components/keyward/configured-vaults"
import { openConnectPasswords } from "@/components/keyward/connect-passwords"
import { notifyError } from "@/components/keyward/notify"
import {
  type PasswordsAvailability,
  RemovalDetails,
  usePasswordsAvailability,
  usePasswordsSupported,
} from "@/components/keyward/passwords-setup"
import { VaultSelect } from "@/components/keyward/vault-select"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { useBackgroundQuery } from "@/hooks/use-background-query"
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
  Card,
  ChoiceSelect,
  Option,
  PageHeader,
  Section,
  SwitchOption,
  useDialogOpening,
} from "./parts"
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

/** The Passwords card: its switch, or the way to set it up first, and how to remove it. */
function PasswordsCard({
  enabled,
  supported,
  availability,
  onEnabledChange,
}: {
  enabled: boolean
  supported: boolean
  availability: PasswordsAvailability | null
  onEnabledChange: (enabled: boolean) => void
}) {
  // Only macOS has Passwords; a switch left on elsewhere can still be turned off.
  if (!supported && !enabled) return null
  // Passwords is set up before its switch can be turned on.
  const appleNeedsSetup = availability === "needsSetup"
  const appleSwitch = (
    <Switch
      aria-label={t("options.vaults.apple.toggle")}
      checked={enabled}
      disabled={availability === null && !enabled}
      onCheckedChange={onEnabledChange}
    />
  )
  return (
    <Card>
      <Option
        name={
          <span className="flex items-center gap-2.5">
            <BrandIcon kind="apple" />
            {providerName("apple")}
          </span>
        }
        description={
          appleNeedsSetup
            ? t("options.vaults.apple.notSetUp")
            : t("options.vaults.apple.description")
        }
      >
        {appleNeedsSetup ? (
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
        )}
      </Option>
      {/* Folded under the switch, as it is needed about once per Mac. */}
      {availability === "ready" && (
        <div className="-mt-1 px-4 pb-3">
          <RemovalDetails />
        </div>
      )}
    </Card>
  )
}

function focusSaveLocation(element: HTMLDivElement | null) {
  if (location.hash === "#vaults?section=save")
    element?.querySelector("button")?.focus()
}

export function VaultsPage() {
  const [settings, update] = useSettings()
  const { data, reload: load } = useBackgroundQuery(
    "bitwarden.accounts",
    null,
    { onError: notifyError },
  )
  const accounts = data ?? []
  const [renaming, setRenaming] = useState<AccountSummary | null>(null)
  /** The account whose sign-out waits for confirmation. */
  const [signingOut, setSigningOut] = useState<AccountSummary | null>(null)
  /** The account being synced now. */
  const [syncing, setSyncing] = useState<string | null>(null)
  const [syncedId, showSynced] = useTransientValue<string>(COPIED_FEEDBACK_MS)

  useEffect(() => {
    const refresh = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && VAULTS_CHANGED_KEY in changes) load()
    }
    browser.storage.onChanged.addListener(refresh)
    return () => browser.storage.onChanged.removeListener(refresh)
  }, [load])

  const passwordsSupported = usePasswordsSupported()
  const passwords = usePasswordsAvailability()

  if (!settings || passwordsSupported === null) return null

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

  const targets = configuredVaults(settings, accounts)
  const defaultTarget =
    targets.find((target) => target.id === settings.defaultSaveTarget)?.id ?? ""

  return (
    <>
      <PageHeader title={t("options.vaults.title")} />
      <PasswordsCard
        enabled={settings.appleEnabled}
        supported={passwordsSupported}
        availability={passwords}
        onEnabledChange={(appleEnabled) => update({ appleEnabled })}
      />
      <Card>
        <Option
          name={
            <span className="flex items-center gap-2.5">
              <BrandIcon kind="bitwarden" />
              {providerName("bitwarden")}
            </span>
          }
          description={
            accounts.length
              ? t("options.vaults.bitwarden.signedInDescription")
              : t("options.vaults.bitwarden.signedOutDescription")
          }
        >
          {accounts.length ? (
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
          )}
        </Option>
        {accounts.map((account) => {
          const justSynced = syncedId === account.id && syncing !== account.id
          const syncLabel = justSynced
            ? t("options.vaults.bitwarden.synced")
            : t("options.vaults.bitwarden.syncNow")
          return (
            <Option
              key={account.id}
              name={account.label}
              description={accountDetail(account)}
            >
              <div className="flex gap-1.5">
                <Button
                  variant="ghost"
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
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("options.vaults.bitwarden.rename")}
                  title={t("options.vaults.bitwarden.rename")}
                  onClick={() => setRenaming(account)}
                >
                  <PencilIcon />
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setSigningOut(account)}
                >
                  {t("options.vaults.bitwarden.signOut")}
                </Button>
              </div>
            </Option>
          )
        })}
        {accounts.length > 0 && (
          <Option
            name={t("options.vaults.autoLock.name")}
            description={t("options.vaults.autoLock.description")}
          >
            <ChoiceSelect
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
      </Card>
      {targets.length > 0 && (
        <Section title={t("options.vaults.saveTarget.title")}>
          <Card>
            <Option name={t("options.vaults.saveTarget.name")}>
              <div ref={focusSaveLocation} className="w-64 max-w-full">
                <VaultSelect
                  vaults={targets}
                  value={defaultTarget}
                  automaticLabel={t("options.sites.value.generalDefault")}
                  onChange={(id) => update({ defaultSaveTarget: id || null })}
                  label={t("options.vaults.saveTarget.name")}
                />
              </div>
            </Option>
          </Card>
        </Section>
      )}
      {/* Never silently switch the destination of an open export or migration after a lock. */}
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

function RenameDialog({
  account,
  onClose,
  onRenamed,
}: {
  account: AccountSummary | null
  onClose: () => void
  onRenamed: () => void
}) {
  const [name, setName] = useState("")
  const opened = useDialogOpening(account, (opening) => {
    setName(opening.name ?? "")
  })

  const save = async () => {
    if (!account) return
    try {
      await callBackground("bitwarden.renameAccount", {
        accountId: account.id,
        name,
      })
      onRenamed()
      onClose()
    } catch (error) {
      notifyError(error)
    }
  }

  return (
    <Dialog open={account !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {t("options.vaults.bitwarden.renameTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("options.vaults.bitwarden.renameDescription")}
            </DialogDescription>
          </DialogHeader>
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={opened?.email}
            aria-label={t("options.vaults.bitwarden.nameLabel")}
            maxLength={100}
            autoFocus
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("options.vaults.bitwarden.cancel")}
            </Button>
            <Button type="submit">{t("options.vaults.bitwarden.save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Asks before an account signs out, as signing in again needs the master password and second step. */
function SignOutDialog({
  account,
  onClose,
  onConfirm,
}: {
  account: AccountSummary | null
  onClose: () => void
  onConfirm: (account: AccountSummary) => void
}) {
  const opened = useDialogOpening(account)
  return (
    <AlertDialog
      open={account !== null}
      onOpenChange={(open) => !open && onClose()}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("options.vaults.bitwarden.signOut")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("options.vaults.bitwarden.signOutConfirm", {
              email: opened?.label ?? "",
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            {t("options.vaults.bitwarden.cancel")}
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              if (account) onConfirm(account)
              onClose()
            }}
          >
            {t("options.vaults.bitwarden.signOut")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
