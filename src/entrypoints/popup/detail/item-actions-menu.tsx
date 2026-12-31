import * as Icons from "lucide-react"
import { useRef, useState } from "react"
import { callBackground } from "@/background/api"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { notify } from "@/components/keyward/notify"
import { BusyButton } from "@/components/ui/button"
import * as Menu from "@/components/ui/dropdown-menu"
import { useAction } from "@/hooks/use-action"
import { t } from "@/lib/i18n"

/** Transfer can be available independently of editing the original item. */
export function ItemActionsMenu(props: {
  vaultId: string
  itemId: string
  name: string
  onDone: () => void
  onDelete?: () => Promise<boolean>
  onTransfer?: () => void
}) {
  const { onDone, onDelete } = props
  const { busy, run } = useAction()
  const [asking, setAsking] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const requestDelete = useRef(false)
  if (!props.onTransfer && !onDelete) return null
  const label = t("popup.detail.more")
  const change = (action: "popup.cloneItem" | "popup.archiveItem") =>
    void run(async () => {
      await callBackground(action, {
        vaultId: props.vaultId,
        itemId: props.itemId,
      })
      notify(
        t(
          action === "popup.cloneItem"
            ? "popup.detail.cloned"
            : "popup.detail.archivedNotice",
          { name: props.name },
        ),
        "success",
      )
      onDone()
    })

  return (
    <>
      <Menu.Root
        disabled={busy}
        onOpenChangeComplete={(open) => {
          if (open || !requestDelete.current) return
          requestDelete.current = false
          // The menu item disappears. Return focus to the stable button before opening the dialog.
          trigger.current?.focus()
          setAsking(true)
        }}
      >
        <Menu.Trigger
          ref={trigger}
          aria-label={label}
          title={label}
          render={
            <BusyButton
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground hover:text-foreground"
              busy={busy}
              icon={<Icons.Ellipsis />}
            />
          }
        />
        <Menu.Content align="end" className="w-auto min-w-44 max-w-80">
          {onDelete &&
            Menu.action(Icons.CopyPlus, t("popup.detail.clone"), () =>
              change("popup.cloneItem"),
            )}
          {props.onTransfer &&
            Menu.action(
              Icons.ArrowRightLeft,
              t("popup.detail.transfer"),
              props.onTransfer,
            )}
          {onDelete && (
            <>
              <Menu.Separator />
              {Menu.action(Icons.Archive, t("popup.detail.archive"), () =>
                change("popup.archiveItem"),
              )}
              {Menu.action(
                Icons.Trash2,
                t("popup.detail.moveToTrash"),
                () => {
                  requestDelete.current = true
                },
                { variant: "destructive" },
              )}
            </>
          )}
        </Menu.Content>
      </Menu.Root>
      {onDelete && (
        <ConfirmDialog
          open={asking}
          title={t("popup.detail.deleteTitle", { name: props.name })}
          description={t("popup.detail.deleteDescription")}
          confirmLabel={t("popup.detail.moveToTrash")}
          onClose={() => setAsking(false)}
          onConfirm={() => void run(onDelete)}
        />
      )}
    </>
  )
}
