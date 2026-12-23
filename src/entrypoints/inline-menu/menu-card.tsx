import type { ReactNode, RefObject } from "react"
import { ScrollArea } from "@/components/ui/scroll-area"
import { cn } from "@/lib/utils"

/**
 * The menu's card. `header` stays above the rows and `footer` below them while the rows scroll on
 * their own, so the filter and a notice stay in view in a long list. Only the rows form the menu
 * that assistive technology announces. The scroll area draws its own scrollbar inside the card, so
 * the card looks the same whether the system shows scrollbars always or only while scrolling. The
 * padding around the card leaves room for its shadow. While `settling`, a shield catches clicks
 * and dims the rows, which stay readable; the keyboard may already move through them undimmed.
 */
export function MenuCard({
  cardRef,
  hidden,
  settling,
  onShieldClick,
  header,
  footer,
  children,
}: {
  cardRef: RefObject<HTMLDivElement | null>
  hidden: boolean
  settling: boolean
  onShieldClick: () => void
  header?: ReactNode
  footer?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="p-2">
      <div
        ref={cardRef}
        aria-busy={settling}
        className={cn(
          "group/card relative flex max-h-(--menu-max-height) w-full flex-col overflow-x-hidden overflow-y-auto rounded-lg border border-border/80 bg-popover text-popover-foreground shadow-md outline-none",
          hidden && "hidden",
        )}
      >
        {header}
        <ScrollArea
          className="flex min-h-0 flex-col has-[[role=menuitem]]:min-h-8"
          viewportClassName="h-auto min-h-0 max-h-96"
        >
          <div role="menu" className="flex flex-col not-empty:p-1.5">
            {children}
          </div>
        </ScrollArea>
        {footer}
        {settling && (
          <div
            aria-hidden="true"
            className="absolute inset-0 z-10 cursor-wait bg-popover/50 group-focus-within/card:opacity-0"
            onClick={onShieldClick}
          />
        )}
      </div>
    </div>
  )
}
