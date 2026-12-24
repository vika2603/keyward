import { ChevronDownIcon } from "lucide-react"
import { type ReactNode, useState } from "react"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { cn } from "@/lib/utils"

/**
 * A folded section, opened by a line of text. The text starts where the labels around it do, so
 * the arrow comes after it.
 */
export function Details({
  title,
  size = "default",
  open: controlledOpen,
  onOpenChange,
  children,
}: {
  title: string
  /** `sm` matches the labels of a small form field. */
  size?: "default" | "sm"
  /** Whether the section is open, which is its own to say unless given. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  children: ReactNode
}) {
  const [ownOpen, setOwnOpen] = useState(false)
  const open = controlledOpen ?? ownOpen
  return (
    <Collapsible open={open} onOpenChange={onOpenChange ?? setOwnOpen}>
      <CollapsibleTrigger
        className={cn(
          "flex items-center gap-1 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
          size === "sm" ? "text-xs font-medium" : "text-sm",
        )}
      >
        {title}
        <ChevronDownIcon
          className={cn("size-3.5 transition-transform", open && "rotate-180")}
        />
      </CollapsibleTrigger>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  )
}
