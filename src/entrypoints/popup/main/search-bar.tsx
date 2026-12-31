import { LoaderCircleIcon, SearchIcon, XIcon } from "lucide-react"
import type { RefObject } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Kbd } from "@/components/ui/kbd"
import { t } from "@/lib/i18n"

/** The search box over the main list; the arrow down key and Enter reach the list's first row. */
export function SearchBar(props: {
  query: string
  passwords: boolean
  searching: boolean
  onQuick: () => void
  disabled: boolean
  autoFocus: boolean
  onQuery: (query: string) => void
  inputRef: RefObject<HTMLInputElement | null>
  onBlur: () => void
  onFocusFirstRow: () => void
  onOpenFirstRow: () => void
}) {
  const { query, onQuery, onFocusFirstRow, onOpenFirstRow } = props
  return (
    <div className="group/search flex h-view-header min-w-0 items-center @max-[520px]/toolbar:pr-2 @max-[520px]/toolbar:pl-4 @min-[520px]/toolbar:col-start-2">
      <div className="relative min-w-0 flex-1">
        {props.searching ? (
          <span
            role="status"
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-brand-ink"
          >
            <LoaderCircleIcon
              aria-hidden="true"
              className="size-4 motion-safe:animate-spin"
            />
            <span className="sr-only">{t("common.loading")}</span>
          </span>
        ) : (
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 size-4 text-muted-foreground group-focus-within/search:text-brand-ink" />
        )}
        <Input
          ref={props.inputRef}
          type="search"
          aria-busy={props.searching || undefined}
          onBlur={props.onBlur}
          disabled={props.disabled}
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
          title={props.passwords ? t("popup.main.searchPasswords") : undefined}
          aria-label={t("popup.main.search")}
          aria-keyshortcuts={props.disabled ? undefined : "/"}
          autoComplete="off"
          spellCheck={false}
          autoFocus={props.autoFocus}
          className="h-8 border-transparent bg-muted pl-8 transition-none disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 dark:bg-muted dark:disabled:bg-muted [&::-webkit-search-cancel-button]:appearance-none pr-16"
        />
        {!props.disabled &&
          (query ? (
            <Button
              variant="ghost"
              size="xs"
              className="absolute top-1/2 right-1.5 -translate-y-1/2 gap-1 px-1 text-muted-foreground"
              actionLabel={t("popup.main.clearSearch")}
              onClick={() => {
                onQuery("")
                props.inputRef.current?.focus()
              }}
            >
              <Kbd aria-hidden="true">Esc</Kbd>
              <XIcon className="size-3.5" />
            </Button>
          ) : (
            <button
              type="button"
              aria-label={t("popup.quick.title")}
              title={t("popup.quick.title")}
              className="absolute top-1/2 right-1.5 flex h-7 -translate-y-1/2 items-center rounded px-0.5 text-muted-foreground hover:text-brand-ink"
              aria-keyshortcuts="Meta+k Control+k"
              onClick={props.onQuick}
            >
              <Kbd aria-hidden="true" className="border bg-background">
                {navigator.platform?.includes("Mac") ? "⌘ K" : "Ctrl K"}
              </Kbd>
            </button>
          ))}
      </div>
    </div>
  )
}
