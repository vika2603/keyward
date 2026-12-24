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
  websiteOnly,
  autoFocus,
  onQuery,
  inputRef,
  onBlur,
  onFocusFirstRow,
  onOpenFirstRow,
}: {
  query: string
  websiteOnly: boolean
  autoFocus: boolean
  onQuery: (query: string) => void
  inputRef: RefObject<HTMLInputElement | null>
  onBlur: () => void
  onFocusFirstRow: () => void
  onOpenFirstRow: () => void
}) {
  return (
    <div className="group/search px-4 pb-2">
      <div className="relative min-w-0 flex-1">
        <SearchIcon className="pointer-events-none absolute top-3 left-3.5 size-4 text-muted-foreground group-focus-within/search:text-brand-ink" />
        <Input
          ref={inputRef}
          type="search"
          onBlur={onBlur}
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
          placeholder={t(
            websiteOnly ? "popup.main.searchWebsite" : "popup.main.search",
          )}
          aria-label={t("popup.main.search")}
          aria-keyshortcuts="/"
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          className={cn(
            // The text starts in the column of the names below.
            "h-10 border-transparent bg-muted pl-[45px] dark:bg-muted [&::-webkit-search-cancel-button]:appearance-none",
            query ? "pr-16" : "pr-10",
          )}
        />
        {query ? (
          <Button
            variant="ghost"
            size="xs"
            className="absolute top-2 right-1.5 gap-1 px-1 text-muted-foreground"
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
            className="absolute top-2.5 right-2 border bg-background group-focus-within/search:hidden"
          >
            /
          </Kbd>
        )}
      </div>
    </div>
  )
}
