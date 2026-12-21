import {
  AppWindowIcon,
  CheckIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  GlobeIcon,
  HistoryIcon,
  LockIcon,
  RefreshCwIcon,
  SettingsIcon,
} from "lucide-react"
import { useContext } from "react"
import keywardMark from "@/assets/mark.svg"
import type { VaultView } from "@/background/api"
import { notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { openOptions } from "../header"
import { closeIfPopup, usePopOut } from "../pop-out"
import { OpenPasswordsContext } from "./list-menu"
import { LockVaultButton } from "./lock-vault"

type ListActions = {
  onRecent: () => void
  host?: string
  vaults: readonly VaultView[]
  onLocked: () => void
}

function MainMenu({ host, vaults, onLocked, onRecent }: ListActions) {
  const popOut = usePopOut()
  const openPasswords = useContext(OpenPasswordsContext)
  const ready = vaults.filter((vault) => vault.status === "ready")
  const apple = ready.some((vault) => vault.kind === "apple")
  const label = t("popup.main.menu")
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={label}
        title={label}
        render={
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground hover:text-foreground"
          />
        }
      >
        <EllipsisIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-auto min-w-44 max-w-[min(20rem,var(--available-width))]"
      >
        <DropdownMenuItem onClick={onRecent}>
          <HistoryIcon />
          {t("popup.recent.title")}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => {
            void browser.runtime.openOptionsPage()
            closeIfPopup()
          }}
        >
          <SettingsIcon />
          {t("popup.settings")}
        </DropdownMenuItem>
        {popOut && (
          <DropdownMenuItem onClick={popOut}>
            <AppWindowIcon />
            {t("popup.popOut")}
          </DropdownMenuItem>
        )}
        {(host || apple) && <DropdownMenuSeparator />}
        {host && (
          <DropdownMenuItem
            onClick={() =>
              openOptions(`sites?host=${encodeURIComponent(host)}`)
            }
          >
            <GlobeIcon />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {t("options.sites.forHost", { host })}
            </span>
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
        {ready.length > 1 && (
          <>
            <DropdownMenuSeparator />
            {ready.map((vault) => (
              <LockVaultButton
                menu
                key={vault.id}
                vault={vault}
                onLocked={onLocked}
              />
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Vault controls stay in the header while the item list scrolls. */
export function MainHeader({
  syncShown,
  syncing,
  synced,
  lockShown,
  lockEnabled,
  onSync,
  onLockAll,
  ...actions
}: ListActions & {
  syncShown: boolean
  syncing: boolean
  synced: boolean
  lockShown: boolean
  lockEnabled: boolean
  onSync: () => void
  onLockAll: () => void
}) {
  return (
    <div className="flex h-14 shrink-0 items-center gap-1 pr-3 pl-4">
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
          size="icon"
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
      {/* Disabled rather than hidden once all is locked, so the buttons beside it stay put. */}
      {lockShown && (
        <Button
          variant="ghost"
          size="icon"
          className="text-muted-foreground hover:text-foreground"
          aria-label={t("popup.main.lockAll")}
          title={t("popup.main.lockAll")}
          disabled={!lockEnabled}
          onClick={onLockAll}
        >
          <LockIcon />
        </Button>
      )}
      <MainMenu {...actions} />
    </div>
  )
}
