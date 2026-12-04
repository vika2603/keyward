import { LoaderCircleIcon } from "lucide-react"
import type { ComponentProps } from "react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/**
 * A button whose action runs in the background, with a spinner before its label while `busy`.
 * While busy it ignores clicks and form submission but keeps the focus, so a keyboard user stays
 * on it through the run and after a failure.
 */
export function BusyButton({
  busy,
  disabled,
  className,
  children,
  ...props
}: ComponentProps<typeof Button> & { busy: boolean }) {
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
      {busy && <LoaderCircleIcon className="animate-spin" aria-hidden="true" />}
      {children}
    </Button>
  )
}
