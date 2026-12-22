import type { ReactNode } from "react"
import { BusyButton } from "@/components/keyward/busy-button"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { t } from "@/lib/i18n"

/** Keep the active tool open while it runs. A nested confirmation stays outside the form. */
export function VaultToolDialog({
  open,
  busy,
  onClose,
  onSubmit,
  title,
  description,
  submitLabel,
  icon,
  disabled,
  children,
  confirmation,
}: {
  open: boolean
  busy: boolean
  onClose: () => void
  onSubmit: () => void
  title: string
  description: string
  submitLabel: string
  icon: ReactNode
  disabled: boolean
  children: ReactNode
  confirmation?: ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            onSubmit()
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {children}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              {t("options.sites.dialog.cancel")}
            </Button>
            <BusyButton
              type="submit"
              busy={busy}
              disabled={disabled}
              icon={icon}
            >
              {submitLabel}
            </BusyButton>
          </DialogFooter>
        </form>
        {confirmation}
      </DialogContent>
    </Dialog>
  )
}
