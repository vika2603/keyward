import { SearchIcon, XIcon } from "lucide-react"
import type { RefObject } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Kbd } from "@/components/ui/kbd"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/** The search box over the main list; the arrow down key and Enter reach the list's first row. */
export function SearchBar({
  query,
  passwords,
  disabled,
  autoFocus,
  onQuery,
  inputRef,
  onBlur,
  onFocusFirstRow,
  onOpenFirstRow,
}: {
  query: string
  passwords: boolean
  disabled: boolean
  autoFocus: boolean
  onQuery: (query: string) => void
  inputRef: RefObject<HTMLInputElement | null>
  onBlur: () => void
  onFocusFirstRow: () => void
  onOpenFirstRow: () => void
}) {
  return (
    <div className="group/search flex h-view-header min-w-0 items-center @max-[520px]/toolbar:pr-2 @max-[520px]/toolbar:pl-4 @min-[520px]/toolbar:col-start-2">
      <div className="relative min-w-0 flex-1">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 size-4 text-muted-foreground group-focus-within/search:text-brand-ink" />
        <Input
          ref={inputRef}
          type="search"
          onBlur={onBlur}
          disabled={disabled}
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          onKeyDown={(event) => {
            // While an input method composes text, Enter, Escape and the arrows belong to it.
            if (event.nativeEvent.isComposing) return
            // Escape clears a search before it closes the popup.
            if (event.key === "Escape" && query) {
              event.preventDefault()
              onQuery("")
            } else if (event.key === "ArrowDown") {
              event.preventDefault()
              onFocusFirstRow()
            } else if (event.key === "Enter") {
              onOpenFirstRow()
            }
          }}
          placeholder={t("popup.main.search")}
          title={passwords ? t("popup.main.searchPasswords") : undefined}
          aria-label={t("popup.main.search")}
          aria-keyshortcuts={disabled ? undefined : "/"}
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          className={cn(
            "h-8 border-transparent bg-muted pl-8 transition-none disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 dark:bg-muted dark:disabled:bg-muted [&::-webkit-search-cancel-button]:appearance-none",
            query ? "pr-16" : "pr-10",
          )}
        />
        {!disabled &&
          (query ? (
            <Button
              variant="ghost"
              size="xs"
              className="absolute top-1/2 right-1.5 -translate-y-1/2 gap-1 px-1 text-muted-foreground"
              aria-label={t("popup.main.clearSearch")}
              title={t("popup.main.clearSearch")}
              onClick={() => {
                onQuery("")
                inputRef.current?.focus()
              }}
            >
              <Kbd aria-hidden="true">Esc</Kbd>
              <XIcon className="size-3.5" />
            </Button>
          ) : (
            <Kbd
              aria-hidden="true"
              className="absolute top-1/2 right-2 -translate-y-1/2 border bg-background group-focus-within/search:hidden"
            >
              /
            </Kbd>
          ))}
      </div>
    </div>
  )
}
