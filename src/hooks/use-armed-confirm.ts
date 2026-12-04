import { type KeyboardEvent, useCallback, useState } from "react"

/**
 * A button that asks for a second click before it acts, as a permanent delete does: the first click
 * arms it, the second runs `onConfirm`, and leaving the button, pressing Escape or a failed
 * `onConfirm` disarms it. Escape is taken from the view, which would go back otherwise.
 */
export function useArmedConfirm(onConfirm: () => Promise<boolean>) {
  const [armed, setArmed] = useState(false)
  const disarm = useCallback(() => setArmed(false), [])
  const confirm = async () => {
    if (!(await onConfirm())) disarm()
  }
  const buttonProps = {
    onClick: () => (armed ? void confirm() : setArmed(true)),
    onBlur: disarm,
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (!armed || event.key !== "Escape") return
      event.preventDefault()
      disarm()
    },
  }
  return { armed, buttonProps }
}
