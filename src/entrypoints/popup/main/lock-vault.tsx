import { LockIcon } from "lucide-react"
import { callBackground, type VaultView } from "@/background/api"
import { vaultLabel } from "@/components/keyward/brand-icon"
import { notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { t } from "@/lib/i18n"

/** A single account's lock, in the overview or in a menu for that account. */
export function LockVaultButton({
  vault,
  onLocked,
  menu = false,
  size = "icon-xs",
}: {
  vault: VaultView
  onLocked?: () => void
  menu?: boolean
  /** Matches the buttons beside it. */
  size?: "icon-xs" | "icon-sm"
}) {
  const label = t("popup.main.lockVault", { vault: vaultLabel(vault) })
  const lock = async () => {
    try {
      await callBackground("popup.lock", { vaultId: vault.id })
    } catch (error) {
      notifyError(error)
    }
    onLocked?.()
  }
  if (menu)
    return (
      <DropdownMenuItem onClick={() => void lock()} title={label}>
        <LockIcon />
        <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
      </DropdownMenuItem>
    )
  return (
    <Button
      variant="ghost"
      size={size}
      className="text-muted-foreground"
      aria-label={label}
      title={label}
      onClick={() => void lock()}
    >
      <LockIcon />
    </Button>
  )
}
