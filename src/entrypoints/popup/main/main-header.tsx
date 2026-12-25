import { ContextMenu } from "@base-ui/react/context-menu"
import {
  AppWindowIcon,
  CheckIcon,
  ClipboardXIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  GlobeIcon,
  HistoryIcon,
  LockIcon,
  LogInIcon,
  RefreshCwIcon,
  SettingsIcon,
} from "lucide-react"
import { useCallback, useContext, useState } from "react"
import keywardMark from "@/assets/mark.svg"
import { callBackground, type VaultView } from "@/background/api"
import { notify, notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useSavedValue } from "@/hooks/use-saved-value"
import { secretCopied } from "@/lib/clipboard-message"
import { t } from "@/lib/i18n"
import { rememberLoginMethods } from "@/lib/settings"
import { cn } from "@/lib/utils"
import { openOptions } from "../header"
import { closeIfPopup, usePopOut } from "../pop-out"
import { OpenPasswordsContext } from "./entry-actions"
import { LockVaultButton } from "./lock-vault"
import { LoginHintDialog } from "./login-hint-dialog"

type MenuActions = {
  account?: VaultView
  onLocked: () => void
  onRecent: () => void
  host?: string
  siteUrl?: string
}

function MainMenu({
  account,
  onLocked,
  host,
  siteUrl,
  ready,
  onRecent,
}: MenuActions & { ready: readonly VaultView[] }) {
  const [origin, setOrigin] = useState("")
  const close = useCallback(() => setOrigin(""), [])
  const rememberMethods = useSavedValue(rememberLoginMethods)
  const copied = useSavedValue(secretCopied)
  const popOut = usePopOut()
  const openPasswords = useContext(OpenPasswordsContext)
  const apple = ready.some((vault) => vault.kind === "apple")
  const label = t("popup.main.menu")
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={label}
          title={label}
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground hover:text-foreground"
            />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-auto min-w-40 max-w-[min(20rem,var(--available-width))] [&_[role=menuitem]]:min-h-8 [&_[role=menuitem]]:gap-2 [&_[role=menuitem]]:px-2 [&_svg]:text-muted-foreground"
        >
          {ready.length > 0 && (
            <>
              <DropdownMenuItem onClick={onRecent}>
                <HistoryIcon />
                {t("popup.recent.title")}
              </DropdownMenuItem>
              {host && (
                <DropdownMenuItem
                  title={t("options.sites.forHost", { host })}
                  onClick={() =>
                    openOptions(`sites?host=${encodeURIComponent(host)}`)
                  }
                >
                  <GlobeIcon />
                  {t("popup.main.siteRules")}
                </DropdownMenuItem>
              )}
              {account?.status === "ready" && ready.length > 1 && (
                <LockVaultButton menu vault={account} onLocked={onLocked} />
              )}
              <DropdownMenuSeparator className="mx-2" />
            </>
          )}
          {rememberMethods && siteUrl && (
            <DropdownMenuItem
              onClick={() => setOrigin(new URL(siteUrl).origin)}
            >
              <LogInIcon />
              {t("popup.method.title")}
            </DropdownMenuItem>
          )}
          {copied && (
            <DropdownMenuItem
              onClick={() =>
                void callBackground("popup.clearClipboard", null).then(
                  () => notify(t("assist.cleared"), "success"),
                  notifyError,
                )
              }
            >
              <ClipboardXIcon />
              {t("assist.clear")}
            </DropdownMenuItem>
          )}
          {popOut && (
            <DropdownMenuItem onClick={popOut}>
              <AppWindowIcon />
              {t("popup.popOut")}
            </DropdownMenuItem>
          )}
          {apple && (
            <DropdownMenuItem
              onClick={() => void openPasswords().catch(notifyError)}
            >
              <ExternalLinkIcon />
              {t("popup.main.openPasswordsApp")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onClick={() => {
              void browser.runtime.openOptionsPage()
              closeIfPopup()
            }}
          >
            <SettingsIcon />
            {t("popup.settings")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {rememberMethods && origin && (
        <LoginHintDialog origin={origin} close={close} />
      )}
    </>
  )
}

function LockAction({
  ready,
  onLockAll,
  onLocked,
}: {
  ready: readonly VaultView[]
  onLockAll: () => void
  onLocked: () => void
}) {
  if (!ready.length) return null
  const button = (
    <Button
      variant="ghost"
      size="icon-sm"
      className="text-muted-foreground hover:text-foreground"
      aria-label={t("popup.main.lockAll")}
      title={t(ready.length > 1 ? "popup.main.lockHint" : "popup.main.lockAll")}
      onClick={onLockAll}
    >
      <LockIcon />
    </Button>
  )
  if (ready.length === 1) return button
  // A vault without matches has no group header on This site.
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger render={button} />
      <DropdownMenuContent className="w-auto min-w-44 max-w-80">
        {ready.map((vault) => (
          <LockVaultButton
            menu
            key={vault.id}
            vault={vault}
            onLocked={onLocked}
          />
        ))}
      </DropdownMenuContent>
    </ContextMenu.Root>
  )
}

/** Vault controls stay in the header while the item list scrolls. */
export function MainHeader({
  syncShown,
  syncing,
  synced,
  vaults,
  onLocked,
  onSync,
  onLockAll,
  ...actions
}: MenuActions & {
  syncShown: boolean
  syncing: boolean
  synced: boolean
  vaults: readonly VaultView[]
  onSync: () => void
  onLockAll: () => void
}) {
  const ready = vaults.filter((vault) => vault.status === "ready")
  return (
    <div className="flex h-14 shrink-0 items-center gap-0.5 pr-5 pl-4">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <img
          src={keywardMark}
          alt=""
          draggable={false}
          className="h-4.5 w-7.5 shrink-0 [color-scheme:light] dark:[color-scheme:dark]"
        />
        <h1 className="min-w-0 truncate wordmark">Keyward</h1>
      </div>
      {/* Focusable while it syncs, as a BusyButton is, but with its own icon turning. */}
      {syncShown && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground hover:text-foreground data-disabled:pointer-events-none data-disabled:opacity-50"
          aria-label={t("popup.main.sync")}
          title={t("popup.main.sync")}
          disabled={syncing}
          focusableWhenDisabled={syncing}
          aria-busy={syncing || undefined}
          onClick={onSync}
        >
          {synced ? (
            <CheckIcon className="text-success" />
          ) : (
            <RefreshCwIcon className={cn(syncing && "animate-spin")} />
          )}
        </Button>
      )}
      <LockAction ready={ready} onLockAll={onLockAll} onLocked={onLocked} />
      <MainMenu ready={ready} onLocked={onLocked} {...actions} />
    </div>
  )
}
