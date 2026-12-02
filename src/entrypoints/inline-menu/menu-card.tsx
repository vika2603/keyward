import type { ReactNode, RefObject } from "react"
import { ScrollArea } from "@/components/ui/scroll-area"
import { cn } from "@/lib/utils"

/**
 * The menu's card. `header` stays above the rows and `footer` below them while the rows scroll on
 * their own, so the filter and a notice stay in view in a long list. The scroll area draws its
 * own scrollbar inside the card, so the card looks the same whether the system shows scrollbars
 * always or only while scrolling. The padding around the card leaves room for its shadow.
 */
export function MenuCard({
  cardRef,
  hidden,
  header,
  footer,
  children,
}: {
  cardRef: RefObject<HTMLDivElement | null>
  hidden: boolean
  header?: ReactNode
  footer?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="p-2">
      <div
        ref={cardRef}
        role="menu"
        className={cn(
          "flex w-full flex-col overflow-hidden rounded-xl border border-border/80 bg-popover text-popover-foreground shadow-md outline-none",
          hidden && "hidden",
        )}
      >
        {header}
        <ScrollArea viewportClassName="max-h-96">
          <div className="flex flex-col pb-1">{children}</div>
        </ScrollArea>
        {footer}
      </div>
    </div>
  )
}
