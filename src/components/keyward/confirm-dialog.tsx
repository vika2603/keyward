import {
  type MouseEvent,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import * as AlertDialog from "@/components/ui/alert-dialog"
import { t } from "@/lib/i18n"

/**
 * How long, in milliseconds, the confirm button ignores pointer clicks once the dialog opens: about
 * the interval of a double click, whose second click may land on the button.
 */
export const CONFIRM_GUARD_MS = 500

/**
 * Asks before a destructive action, in a dialog over the view rather than on the button that
 * asked, so that a double click or Enter pressed twice cannot confirm it. The focus starts on
 * Cancel; Escape cancels, and a click outside does nothing. Once the dialog has left the page, the
 * focus goes back to the element that had it when the dialog opened, and only then does a confirmed
 * action run, so the view shows it busy and moves the focus on as for any other button.
 */
export function ConfirmDialog(props: {
  open: boolean
  title: string
  description: string
  confirmLabel: string
  confirmVariant?: "default" | "destructive"
  /** The dialog asks to close, confirmed or not; `open` is to turn false. */
  onClose: () => void
  /** The user confirmed. Called once, after the dialog has closed and given the focus back. */
  onConfirm: () => void
}) {
  const { confirmVariant = "destructive", onClose } = props
  const cancelButton = useRef<HTMLButtonElement>(null)
  const returnTarget = useRef<HTMLElement | null>(null)
  const openedAt = useRef(0)
  const confirmed = useRef(false)
  // Counts the times the dialog has left the page; the effect below follows each one.
  const [closings, setClosings] = useState(0)
  const runConfirmed = useEffectEvent(props.onConfirm)

  // Before the dialog moves the focus into itself, which it does after the layout effects.
  useLayoutEffect(() => {
    if (!props.open) return
    openedAt.current = performance.now()
    confirmed.current = false
    const focused = document.activeElement
    returnTarget.current = focused instanceof HTMLElement ? focused : null
  }, [props.open])

  useEffect(() => {
    if (closings === 0) return
    const target = returnTarget.current
    returnTarget.current = null
    if (target?.isConnected) target.focus()
    if (!confirmed.current) return
    confirmed.current = false
    runConfirmed()
  }, [closings])

  const confirm = (event: MouseEvent<HTMLButtonElement>) => {
    // A click from the keyboard has no click count; only a pointer's can be part of a double click.
    const fromPointer = event.detail > 0
    const tooSoon = performance.now() - openedAt.current < CONFIRM_GUARD_MS
    if (fromPointer && tooSoon) return
    confirmed.current = true
    onClose()
  }

  return (
    <AlertDialog.Root
      open={props.open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) setClosings((count) => count + 1)
      }}
    >
      <AlertDialog.Content
        size="sm"
        initialFocus={cancelButton}
        finalFocus={false}
      >
        <AlertDialog.Header>
          <AlertDialog.Title className="max-h-[35vh] overflow-y-auto [overflow-wrap:anywhere]">
            {props.title}
          </AlertDialog.Title>
          <AlertDialog.Description>{props.description}</AlertDialog.Description>
        </AlertDialog.Header>
        <AlertDialog.Footer>
          <AlertDialog.Cancel ref={cancelButton}>
            {t("popup.cancel")}
          </AlertDialog.Cancel>
          <AlertDialog.Action variant={confirmVariant} onClick={confirm}>
            {props.confirmLabel}
          </AlertDialog.Action>
        </AlertDialog.Footer>
      </AlertDialog.Content>
    </AlertDialog.Root>
  )
}
