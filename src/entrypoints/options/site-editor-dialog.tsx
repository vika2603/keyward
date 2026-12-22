import type { ReactNode } from "react"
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
import { useEditorFocus } from "./parts"

/** Shared scrolling form and focus handling for site and rule editors. */
export function SiteEditorDialog({
  open,
  title,
  description,
  saving,
  canSubmit,
  submitLabel,
  onClose,
  onSubmit,
  children,
}: {
  open: boolean
  title: string
  description: string
  saving: boolean
  canSubmit: boolean
  submitLabel: string
  onClose: () => void
  onSubmit: () => void
  children: ReactNode
}) {
  const { focusForm, finalFocus } = useEditorFocus()
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        finalFocus={finalFocus}
        className="overflow-hidden p-0 sm:max-w-xl"
      >
        <form
          ref={focusForm}
          className="flex max-h-[calc(100svh-2rem)] min-w-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault()
            onSubmit()
          }}
        >
          <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12">
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription className="sr-only">
              {description}
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-h-0 flex-col gap-5 overflow-y-auto px-5 py-4">
            {children}
          </div>
          <DialogFooter className="m-0 shrink-0 bg-popover px-5 py-3 sm:flex-row max-sm:flex-row max-sm:justify-end">
            <Button
              type="button"
              disabled={saving}
              variant="outline"
              onClick={onClose}
            >
              {t("options.sites.dialog.cancel")}
            </Button>
            <Button type="submit" disabled={saving || !canSubmit}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
