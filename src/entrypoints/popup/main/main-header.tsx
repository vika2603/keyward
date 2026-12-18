import { CheckIcon, LockIcon, RefreshCwIcon } from "lucide-react"
import keywardMark from "@/assets/mark.svg"
import { Button } from "@/components/ui/button"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { PopOutButton, SettingsButton } from "../header"

/** Vault controls stay in the header while the item list scrolls. */
export function MainHeader({
  syncShown,
  syncing,
  synced,
  lockShown,
  lockEnabled,
  onSync,
  onLockAll,
}: {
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
      <div className="ml-2 flex items-center gap-1">
        <SettingsButton />
        <PopOutButton />
      </div>
    </div>
  )
}
