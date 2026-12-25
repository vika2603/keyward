import { HistoryIcon } from "lucide-react"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/**
 * The color of a row's secondary text. On a highlighted row's fill, the muted color falls below AA
 * contrast, so the text darkens while the enclosing `group/row` is hovered or holds the focus.
 */
export const rowDetailClass =
  "text-muted-foreground group-focus-within/row:text-foreground/70 group-hover/row:text-foreground/70"

/**
 * An item's two lines: the first, usually a login's username, with its site or name below it, or
 * after it on the same line when the list is compact.
 */
export function LoginLabel({
  primary,
  detail,
  compact,
  lastUsed = false,
}: {
  /** The first line; empty shows that the login has no username. */
  primary: string
  detail: string
  compact: boolean
  lastUsed?: boolean
}) {
  return (
    <span
      className={cn(
        "flex min-w-0 flex-1",
        compact ? "items-baseline gap-2" : "flex-col",
      )}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <span
          className="truncate text-sm font-medium"
          title={primary || undefined}
        >
          {primary || t("common.noUsername")}
        </span>
        {lastUsed && <LastUsedIcon />}
      </span>
      <span
        title={detail || undefined}
        className={cn(
          "truncate text-xs",
          rowDetailClass,
          compact && "max-w-[45%] shrink-0",
        )}
      >
        {detail}
      </span>
    </span>
  )
}

export function LastUsedIcon() {
  const label = t("common.lastUsed")
  return (
    <span
      role="img"
      title={label}
      aria-label={label}
      className="inline-flex shrink-0 text-brand-ink/80"
    >
      <HistoryIcon aria-hidden="true" className="size-[13px]" />
    </span>
  )
}
