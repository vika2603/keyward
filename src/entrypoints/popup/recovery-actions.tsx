import { ArchiveRestoreIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { callBackground } from "@/background/api"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import {
  notify,
  notifyError,
  notifyWithUndo,
} from "@/components/keyward/notify"
import { BusyButton } from "@/components/ui/button"
import { useAction } from "@/hooks/use-action"
import { t } from "@/lib/i18n"
import type { VaultInfo } from "@/lib/providers/types"

/** Only Bitwarden supports restoring a trashed item. Never undo a permanent deletion. */
export async function trashItem(
  { id: vaultId, kind }: VaultInfo,
  type: "login" | "note",
  itemId: string,
  name: string,
) {
  if (type === "note")
    await callBackground("popup.removeNote", { vaultId, noteId: itemId })
  else await callBackground("popup.removeLogin", { vaultId, loginId: itemId })
  const message = t("popup.detail.deletedNotice", { name })
  if (kind !== "bitwarden") return notify(message, "success")
  notifyWithUndo(message, () => {
    void callBackground("popup.restoreItem", { vaultId, itemId }).then(
      () => notify(t("popup.trash.restored", { name }), "success"),
      notifyError,
    )
  })
}

interface RecoveryTarget {
  vaultId: string
  itemId: string
  name: string
  onDone: () => void
}

const commands = {
  restore: ["popup.restoreItem", "popup.trash.restored"],
  unarchive: ["popup.unarchiveItem", "popup.archive.unarchived"],
  purge: ["popup.purgeItem", "popup.trash.purged"],
} as const

type Command = keyof typeof commands

/** Restore and delete share a single in-flight guard. Move focus or leave the view only on success. */
export function useRecovery({ vaultId, itemId, name, onDone }: RecoveryTarget) {
  const { run } = useAction()
  const [running, setRunning] = useState<Command | null>(null)
  const perform = (action: Command) =>
    run(async () => {
      setRunning(action)
      try {
        const [request, message] = commands[action]
        await callBackground(request, { vaultId, itemId })
        notify(t(message, { name }), "success")
        onDone()
      } finally {
        setRunning(null)
      }
    })
  return { running, perform }
}

export const rowButtonClass =
  "hover:bg-card hover:text-brand-ink focus-visible:bg-card focus-visible:text-brand-ink dark:hover:bg-card"

type RecoveryProps = RecoveryTarget & { editable: boolean; row?: boolean }

function RecoveryActions(props: RecoveryProps & { trash: boolean }) {
  const { trash, row, name } = props
  const { running, perform } = useRecovery(props)
  const [confirm, setConfirm] = useState(false)
  if (!props.editable)
    return row ? null : (
      <p className="text-xs text-muted-foreground">
        {t("popup.trash.readOnly")}
      </p>
    )

  function button(action: Command) {
    const key =
      action === "unarchive"
        ? "popup.archive.unarchive"
        : (`popup.trash.${action}` as const)
    const label = t(key)
    const Icon = action === "purge" ? Trash2Icon : ArchiveRestoreIcon
    return (
      <BusyButton
        variant={row ? "ghost" : "outline"}
        size={row ? "icon-sm" : undefined}
        className={row ? rowButtonClass : undefined}
        aria-label={row ? t(`${key}For`, { name }) : undefined}
        title={row ? label : undefined}
        icon={<Icon />}
        busy={running === action}
        disabled={running !== null}
        onClick={() =>
          action === "purge" ? setConfirm(true) : void perform(action)
        }
      >
        {!row && label}
      </BusyButton>
    )
  }
  const actions = (
    <>
      {button(trash ? "restore" : "unarchive")}
      {trash && button("purge")}
    </>
  )
  const dialog = trash && (
    <ConfirmDialog
      open={confirm}
      title={t("popup.trash.purgeTitle", { name })}
      description={t("popup.cannotUndo")}
      confirmLabel={t("popup.trash.purge")}
      onClose={() => setConfirm(false)}
      onConfirm={() => void perform("purge")}
    />
  )
  if (row)
    return (
      <>
        {actions}
        {dialog}
      </>
    )
  return (
    <div className={trash ? "flex flex-col gap-2" : "flex flex-col gap-1.5"}>
      {actions}
      {dialog}
      {!trash && (
        <p className="text-xs text-muted-foreground">
          {t("popup.archive.hint")}
        </p>
      )}
    </div>
  )
}

export function TrashActions(props: RecoveryProps) {
  return <RecoveryActions {...props} trash />
}
export function ArchiveActions(props: RecoveryProps) {
  return <RecoveryActions {...props} trash={false} />
}
