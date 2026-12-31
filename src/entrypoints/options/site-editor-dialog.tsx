import type { ReactNode } from "react"
import { ActionForm } from "@/components/keyward/form-field"
import { Button } from "@/components/ui/button"
import * as Dialog from "@/components/ui/dialog"
import { t } from "@/lib/i18n"
import { useEditorFocus } from "./parts"

/** Shared scrolling form and focus handling for site and rule editors. */
export function SiteEditorDialog(props: {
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
  const { onClose, onSubmit } = props
  const { focusForm, finalFocus } = useEditorFocus()
  return (
    <Dialog.Root open={props.open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Content
        finalFocus={finalFocus}
        className="overflow-hidden p-0 sm:max-w-xl"
      >
        <ActionForm
          ref={focusForm}
          className="flex max-h-[calc(100svh-2rem)] min-w-0 flex-col"
          onSubmit={onSubmit}
        >
          <Dialog.Header className="shrink-0 border-b px-5 py-4 pr-12">
            <Dialog.Title>{props.title}</Dialog.Title>
            <Dialog.Description className="sr-only">
              {props.description}
            </Dialog.Description>
          </Dialog.Header>
          <div className="flex min-h-0 flex-col gap-5 overflow-y-auto px-5 py-4">
            {props.children}
          </div>
          <Dialog.Footer className="m-0 shrink-0 bg-popover px-5 py-3 sm:flex-row max-sm:flex-row max-sm:justify-end">
            <Button
              type="button"
              disabled={props.saving}
              variant="outline"
              onClick={onClose}
            >
              {t("options.sites.dialog.cancel")}
            </Button>
            <Button type="submit" disabled={props.saving || !props.canSubmit}>
              {props.submitLabel}
            </Button>
          </Dialog.Footer>
        </ActionForm>
      </Dialog.Content>
    </Dialog.Root>
  )
}
