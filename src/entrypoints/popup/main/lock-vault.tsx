import { LockIcon } from "lucide-react"
import { callBackground, type VaultView } from "@/background/api"
import { vaultLabel } from "@/components/keyward/brand-icon"
import { notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import * as Menu from "@/components/ui/dropdown-menu"
import { t } from "@/lib/i18n"

/** A single account's lock, in the overview or in a menu for that account. */
export function LockVaultButton(props: {
  vault: VaultView
  onLocked?: () => void
  menu?: boolean
  /** Matches the buttons beside it. */
  size?: "icon-xs" | "icon-sm"
}) {
  const { menu = false, size = "icon-xs" } = props
  const label = t("popup.main.lockVault", { vault: vaultLabel(props.vault) })
  const lock = async () => {
    try {
      await callBackground("popup.lock", { vaultId: props.vault.id })
    } catch (error) {
      notifyError(error)
    }
    props.onLocked?.()
  }
  if (menu)
    return (
      <Menu.Item onClick={() => void lock()} title={label}>
        <LockIcon />
        <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
      </Menu.Item>
    )
  return (
    <Button
      variant="ghost"
      size={size}
      className="text-muted-foreground"
      actionLabel={label}
      onClick={() => void lock()}
    >
      <LockIcon />
    </Button>
  )
}
