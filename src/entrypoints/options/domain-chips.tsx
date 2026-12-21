import { CheckIcon, XIcon } from "lucide-react"
import { useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { t } from "@/lib/i18n"
import { parseRegexDomainEntry } from "@/lib/site"
import { DomainChipContent, PatternInput } from "./pattern-input"

function editOf(entry?: string) {
  if (!entry) return null
  const pattern = parseRegexDomainEntry(entry)
  return { entry, value: pattern ?? entry, regex: pattern !== null }
}

/** The add field keeps its draft while a chip is edited. The parent form commits both on Save. */
export function useDomainChips(
  entries: string[],
  setEntries: (next: string[]) => void,
  parse: (value: string, regex: boolean) => string | null,
  initial?: string,
) {
  const [edit, setEdit] = useState(() => editOf(initial))
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const original = editOf(edit?.entry)
  // Keep legacy single-label entries when the user has not changed them.
  const parsed =
    edit &&
    edit.value.trim() === original?.value &&
    edit.regex === original.regex
      ? edit.entry
      : edit && parse(edit.value, edit.regex)
  const preview =
    edit && parsed
      ? entries.map((entry) => (entry === edit.entry ? parsed : entry))
      : entries

  const cancel = () => {
    setEdit(null)
    setError(null)
  }
  const commit = () => {
    if (!edit) return entries
    if (!parsed || (parsed !== edit.entry && entries.includes(parsed))) {
      if (parsed)
        setError(t("options.sites.siteDialog.listed", { site: parsed }))
      else
        setError(
          t(
            edit.regex
              ? "options.sites.ruleDialog.invalidRegex"
              : "options.sites.ruleDialog.invalidSite",
          ),
        )
      return null
    }
    setEntries(preview)
    cancel()
    return preview
  }
  const select = (entry: string) => {
    if (edit && !commit()) return
    setEdit(editOf(entry))
  }
  return {
    entries,
    edit,
    preview,
    input,
    error,
    select,
    cancel,
    commit,
    change(value: string, regex: boolean) {
      if (edit) setEdit({ ...edit, value, regex })
      setError(null)
    },
    remove(entry: string) {
      if (entry === edit?.entry) cancel()
      setEntries(entries.filter((item) => item !== entry))
      input.current?.focus()
    },
  }
}

export function DomainChips({
  chips,
  noteOf,
}: {
  chips: ReturnType<typeof useDomainChips>
  noteOf?: (entry: string) => string | null
}) {
  const { edit, input } = chips
  const finish = (save: boolean) => {
    if (save && !chips.commit()) return
    if (!save) chips.cancel()
    input.current?.focus()
  }
  if (!chips.entries.length) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {chips.entries.map((entry) => {
        const label = t("options.sites.sites.edit", { site: entry })
        if (edit?.entry === entry)
          return (
            <div
              key={entry}
              className="flex w-72 max-w-full items-center gap-1"
            >
              <PatternInput
                aria-label={label}
                value={edit.value}
                isRegex={edit.regex}
                onRegexChange={(next) => chips.change(edit.value, next)}
                onChange={(event) =>
                  chips.change(event.target.value, edit.regex)
                }
                aria-invalid={!!chips.error || undefined}
                onKeyDown={(event) => {
                  if (
                    event.nativeEvent.isComposing ||
                    (event.key !== "Enter" && event.key !== "Escape")
                  )
                    return
                  event.preventDefault()
                  event.stopPropagation()
                  finish(event.key === "Enter")
                }}
                className="h-7 text-xs"
                autoFocus
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t("options.sites.dialog.save")}
                onClick={() => finish(true)}
              >
                <CheckIcon />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t("options.sites.dialog.cancel")}
                onClick={() => finish(false)}
              >
                <XIcon />
              </Button>
            </div>
          )
        const note = noteOf?.(entry)
        return (
          <span
            key={entry}
            className="inline-flex max-w-full items-center gap-1 rounded-md border border-border/80 bg-background py-0.5 pr-1 pl-2 text-xs font-medium shadow-2xs"
          >
            <button
              type="button"
              aria-label={label}
              title={t("options.sites.domains.editChip")}
              onClick={() => chips.select(entry)}
              className="inline-flex min-w-0 items-center gap-1.5 rounded-xs text-left [overflow-wrap:anywhere] hover:text-brand-ink"
            >
              <DomainChipContent entry={entry} />
              {note && (
                <span className="font-normal text-muted-foreground">
                  {note}
                </span>
              )}
            </button>
            <button
              type="button"
              aria-label={t("options.sites.ruleDialog.removeSite", {
                site: entry,
              })}
              onClick={() => chips.remove(entry)}
              className="shrink-0 rounded-xs p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <XIcon className="size-3" />
            </button>
          </span>
        )
      })}
      {chips.error && (
        <p role="alert" className="w-full text-xs text-destructive">
          {chips.error}
        </p>
      )}
    </div>
  )
}
