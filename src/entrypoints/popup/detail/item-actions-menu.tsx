import {
  ArchiveIcon,
  ArrowRightLeftIcon,
  CopyPlusIcon,
  EllipsisIcon,
  Trash2Icon,
} from "lucide-react"
import { useRef, useState } from "react"
import { callBackground } from "@/background/api"
import { BusyButton } from "@/components/keyward/busy-button"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { notify } from "@/components/keyward/notify"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useAction } from "@/hooks/use-action"
import { t } from "@/lib/i18n"

/** Transfer can be available independently of editing the original item. */
export function ItemActionsMenu({
  vaultId,
  itemId,
  name,
  onDone,
  onDelete,
  onTransfer,
}: {
  vaultId: string
  itemId: string
  name: string
  onDone: () => void
  onDelete?: () => Promise<boolean>
  onTransfer?: () => void
}) {
  const { busy, run } = useAction()
  const [asking, setAsking] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const requestDelete = useRef(false)
  if (!onTransfer && !onDelete) return null
  const label = t("popup.detail.more")
  const change = (action: "popup.cloneItem" | "popup.archiveItem") =>
    void run(async () => {
      await callBackground(action, { vaultId, itemId })
      notify(
        t(
          action === "popup.cloneItem"
            ? "popup.detail.cloned"
            : "popup.detail.archivedNotice",
          { name },
        ),
        "success",
      )
      onDone()
    })
  return (
    <>
      <DropdownMenu
        disabled={busy}
        onOpenChangeComplete={(open) => {
          if (open || !requestDelete.current) return
          requestDelete.current = false
          // The menu item disappears. Return focus to the stable button before opening the dialog.
          trigger.current?.focus()
          setAsking(true)
        }}
      >
        <DropdownMenuTrigger
          ref={trigger}
          aria-label={label}
          title={label}
          render={
            <BusyButton
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground hover:text-foreground"
              busy={busy}
              icon={<EllipsisIcon />}
            />
          }
        />
        <DropdownMenuContent align="end" className="w-auto min-w-44 max-w-80">
          {onDelete && (
            <DropdownMenuItem onClick={() => change("popup.cloneItem")}>
              <CopyPlusIcon />
              {t("popup.detail.clone")}
            </DropdownMenuItem>
          )}
          {onTransfer && (
            <DropdownMenuItem onClick={onTransfer}>
              <ArrowRightLeftIcon />
              {t("popup.detail.transfer")}
            </DropdownMenuItem>
          )}
          {onDelete && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => change("popup.archiveItem")}>
                <ArchiveIcon />
                {t("popup.detail.archive")}
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                onClick={() => {
                  requestDelete.current = true
                }}
              >
                <Trash2Icon />
                {t("popup.detail.moveToTrash")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {onDelete && (
        <ConfirmDialog
          open={asking}
          title={t("popup.detail.deleteTitle", { name })}
          description={t("popup.detail.deleteDescription")}
          confirmLabel={t("popup.detail.moveToTrash")}
          onClose={() => setAsking(false)}
          onConfirm={() => void run(onDelete)}
        />
      )}
    </>
  )
}
