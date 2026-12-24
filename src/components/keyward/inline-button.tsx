import type { ComponentProps } from "react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/**
 * An action among fields or lines of text. It has no fill of its own, not even while hovered, so
 * its icon or text starts exactly where they do.
 */
export function InlineButton({
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, "variant" | "size" | "className"> & {
  className?: string
}) {
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      className={cn(
        "-ml-px px-0 text-foreground hover:text-brand-ink hover:no-underline",
        className,
      )}
      {...props}
    />
  )
}
