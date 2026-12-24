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
  emphasized = "",
  compact,
}: {
  /** The first line; empty shows that the login has no username. */
  primary: string
  detail: string
  /** The start of `detail` that stands out, such as the subdomain of its site. */
  emphasized?: string
  compact: boolean
}) {
  return (
    <span
      className={cn(
        "flex min-w-0 flex-1",
        compact ? "items-baseline gap-2" : "flex-col",
      )}
    >
      <span
        className="truncate text-sm font-medium"
        title={primary || undefined}
      >
        {primary || t("common.noUsername")}
      </span>
      <span
        title={detail || undefined}
        className={cn(
          "truncate text-xs",
          rowDetailClass,
          compact && "max-w-[45%] shrink-0",
        )}
      >
        {emphasized && (
          <span className="font-semibold text-foreground">{emphasized}</span>
        )}
        {detail.slice(emphasized.length)}
      </span>
    </span>
  )
}
