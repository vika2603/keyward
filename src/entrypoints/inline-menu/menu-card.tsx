import type { ReactNode, RefObject } from "react"
import { ScrollArea } from "@/components/ui/scroll-area"
import { cn } from "@/lib/utils"

/**
 * The menu's card. `header` stays above the rows and `footer` below them while the rows scroll on
 * their own, so the filter and a notice stay in view in a long list. Only the rows form the menu
 * that assistive technology announces. The scroll area draws its own scrollbar inside the card, so
 * the card looks the same whether the system shows scrollbars always or only while scrolling. The
 * padding around the card leaves room for its shadow.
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
        className={cn(
          "flex max-h-(--menu-max-height) w-full flex-col overflow-x-hidden overflow-y-auto rounded-xl border border-border/80 bg-popover text-popover-foreground shadow-md outline-none",
          hidden && "hidden",
        )}
      >
        {header}
        <ScrollArea
          className="flex min-h-0 flex-col has-[[role=menuitem]]:min-h-8"
          viewportClassName="h-auto min-h-0 max-h-96"
        >
          <div role="menu" className="flex flex-col pb-1">
            {children}
          </div>
        </ScrollArea>
        {footer}
      </div>
    </div>
  )
}
