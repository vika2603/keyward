import { ChevronLeftIcon } from "lucide-react"
import { type ReactNode, useEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"

type ViewHeaderProps = {
  title?: string
  className?: string
  children?: ReactNode
} & (
  | { onBack: () => void; focusTitle?: boolean }
  | {
      icon: ReactNode
      tabs?: ReactNode
      search?: ReactNode
    }
)

/** Keep the title and actions anchored when navigating between views. */
export function ViewHeader(props: ViewHeaderProps) {
  const titleRef = useRef<HTMLHeadingElement>(null)
  const focusTitle = "onBack" in props && props.focusTitle
  const tabs = "icon" in props && props.tabs
  const search = "icon" in props && props.search
  useEffect(() => {
    if (focusTitle) titleRef.current?.focus()
  }, [focusTitle])

  return (
    <header
      className={cn(
        "grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center bg-background",
        search &&
          "@min-[520px]/toolbar:grid-cols-[minmax(148px,1fr)_minmax(0,32rem)_minmax(148px,1fr)]",
        props.className,
      )}
    >
      <div
        className={
          search
            ? "sr-only"
            : "flex h-view-header min-w-0 items-center gap-1 pr-4 pl-3"
        }
      >
        {"onBack" in props ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground hover:text-foreground"
            aria-label={t("popup.back")}
            onClick={props.onBack}
          >
            <ChevronLeftIcon />
          </Button>
        ) : (
          props.icon && (
            <span className="flex size-7 shrink-0 items-center justify-center">
              {props.icon}
            </span>
          )
        )}
        {props.title && (
          <h1
            ref={titleRef}
            tabIndex={focusTitle ? -1 : undefined}
            className="truncate text-[15px] font-semibold tracking-tight outline-none"
          >
            {props.title}
          </h1>
        )}
      </div>
      {search}
      <div className="flex shrink-0 items-center justify-end gap-0.5 pr-5">
        {props.children}
      </div>
      {tabs && <div className="col-span-full min-w-0 px-4 pb-2">{tabs}</div>}
    </header>
  )
}
