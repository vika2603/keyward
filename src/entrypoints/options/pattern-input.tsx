import { RegexIcon } from "lucide-react"
import type { ComponentProps } from "react"
import { SiteIcon } from "@/components/keyward/site-icon"
import { Input } from "@/components/ui/input"
import { Toggle } from "@/components/ui/toggle"
import { t } from "@/lib/i18n"
import { normalizeGlobHost, parseRegexDomainEntry } from "@/lib/site"
import { cn } from "@/lib/utils"

export function isRegexPatternValid(pattern: string): boolean {
  if (!pattern.trim()) return false
  try {
    new RegExp(pattern, "i")
    return true
  } catch {
    return false
  }
}

/** Domain/regex input with an inline `.*` toggle inside the right edge, like an IDE search box. */
export function PatternInput({
  isRegex,
  onRegexChange,
  className,
  ...props
}: ComponentProps<typeof Input> & {
  isRegex: boolean
  onRegexChange: (next: boolean) => void
}) {
  const toggleLabel = t("options.sites.ruleDialog.useRegex")
  return (
    <div className="relative min-w-0 flex-1">
      <Input
        className={cn("pr-9", isRegex && "font-mono text-xs", className)}
        autoComplete="off"
        spellCheck={false}
        {...props}
      />
      <div className="absolute inset-y-0 right-1 flex items-center">
        <Toggle
          size="icon-xs"
          pressed={isRegex}
          onPressedChange={onRegexChange}
          aria-label={toggleLabel}
          title={toggleLabel}
          className="text-muted-foreground hover:text-foreground aria-pressed:border-primary/40 aria-pressed:bg-primary/15 aria-pressed:text-primary"
        >
          <RegexIcon />
        </Toggle>
      </div>
    </div>
  )
}

/** Renders a plain domain, wildcard glob, or regex entry inside a pill chip. */
export function DomainChipContent({ entry }: { entry: string }) {
  const regexPattern = parseRegexDomainEntry(entry)
  if (regexPattern !== null) {
    return (
      <>
        <span className="font-mono text-[11px]">{regexPattern}</span>
        <span className="rounded bg-muted px-1 py-0.2 text-[10px] font-medium text-muted-foreground">
          {t("options.sites.rules.regexBadge")}
        </span>
      </>
    )
  }
  if (normalizeGlobHost(entry) !== null) {
    return (
      <>
        <span className="font-mono text-[11px]">{entry}</span>
        <span className="rounded bg-muted px-1 py-0.2 text-[10px] font-medium text-muted-foreground">
          {t("options.sites.rules.globBadge")}
        </span>
      </>
    )
  }
  return (
    <>
      <SiteIcon
        host={entry}
        text={entry}
        className="size-3.5 rounded-xs text-[9px]"
      />
      <span>{entry}</span>
    </>
  )
}
