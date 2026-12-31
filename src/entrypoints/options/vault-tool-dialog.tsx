import type { ReactNode } from "react"
import { ActionForm } from "@/components/keyward/form-field"
import { BusyButton, Button } from "@/components/ui/button"
import * as Dialog from "@/components/ui/dialog"
import { t } from "@/lib/i18n"

/** Keep the active tool open while it runs. A nested confirmation stays outside the form. */
export function VaultToolDialog(props: {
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
  const { onClose, onSubmit } = props
  return (
    <Dialog.Root
      open={props.open}
      onOpenChange={(next) => !next && !props.busy && onClose()}
    >
      <Dialog.Content>
        <ActionForm className="flex flex-col gap-4" onSubmit={onSubmit}>
          <Dialog.Header>
            <Dialog.Title>{props.title}</Dialog.Title>
            <Dialog.Description>{props.description}</Dialog.Description>
          </Dialog.Header>
          {props.children}
          <Dialog.Footer>
            <Button
              type="button"
              variant="outline"
              disabled={props.busy}
              onClick={onClose}
            >
              {t("options.sites.dialog.cancel")}
            </Button>
            <BusyButton
              type="submit"
              busy={props.busy}
              disabled={props.disabled}
              icon={props.icon}
            >
              {props.submitLabel}
            </BusyButton>
          </Dialog.Footer>
        </ActionForm>
        {props.confirmation}
      </Dialog.Content>
    </Dialog.Root>
  )
}
