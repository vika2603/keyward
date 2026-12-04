import { LoaderCircleIcon } from "lucide-react"
import type { ComponentProps, ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/**
 * A button whose action runs in the background, with a spinner in place of its `icon`, or before
 * its label, while `busy`. While busy it ignores clicks and form submission but keeps the focus,
 * so a keyboard user stays on it through the run and after a failure.
 */
export function BusyButton({
  busy,
  icon,
  disabled,
  className,
  children,
  ...props
}: ComponentProps<typeof Button> & { busy: boolean; icon?: ReactNode }) {
  return (
    <Button
      disabled={busy || disabled}
      focusableWhenDisabled={busy}
      aria-busy={busy || undefined}
      // Without the disabled attribute, the button's own disabled style does not apply.
      className={cn(
        "data-disabled:pointer-events-none data-disabled:opacity-50",
        className,
      )}
      {...props}
    >
      {busy ? (
        <LoaderCircleIcon className="animate-spin" aria-hidden="true" />
      ) : (
        icon
      )}
      {children}
    </Button>
  )
}

/**
 * The state of one of several native buttons whose requests run one at a time, where `running` is
 * the key of the button whose request runs. That button keeps the focus, as `BusyButton` does, and
 * the others are disabled. Its click handler still has to ignore a click while a request runs.
 */
export function busyRowState(running: string | null, key: string) {
  const isRunning = running === key
  return {
    disabled: running !== null && !isRunning,
    "aria-disabled": isRunning || undefined,
    "aria-busy": isRunning || undefined,
  }
}
