import { ChevronDownIcon, ChevronRightIcon } from "lucide-react"
import { type ReactNode, useState } from "react"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { cn } from "@/lib/utils"

/** A folded section, opened by a line of text. */
export function Details({
  title,
  size = "default",
  open: controlledOpen,
  onOpenChange,
  children,
}: {
  title: string
  /** `sm` lines its text up with the labels of a small form, so the arrow comes after it. */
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
        {size === "default" && (
          <ChevronRightIcon
            className={cn("size-4 transition-transform", open && "rotate-90")}
          />
        )}
        {title}
        {size === "sm" && (
          <ChevronDownIcon
            className={cn(
              "size-3.5 transition-transform",
              open && "rotate-180",
            )}
          />
        )}
      </CollapsibleTrigger>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  )
}
