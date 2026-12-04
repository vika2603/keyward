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
