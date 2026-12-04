import { LoaderCircleIcon } from "lucide-react"
import type { ComponentProps } from "react"
import { Button } from "@/components/ui/button"

/** A button whose action runs in the background: disabled while `busy`, with a spinner before its label. */
export function BusyButton({
  busy,
  disabled,
  children,
  ...props
}: ComponentProps<typeof Button> & { busy: boolean }) {
  return (
    <Button
      disabled={busy || disabled}
      aria-busy={busy || undefined}
      {...props}
    >
      {busy && <LoaderCircleIcon className="animate-spin" aria-hidden="true" />}
      {children}
    </Button>
  )
}
