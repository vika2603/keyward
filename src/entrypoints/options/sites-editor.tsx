import { PlusIcon, XIcon } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Field, FieldError } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { t } from "@/lib/i18n"
import { parseSiteEntry } from "@/lib/site-rules"
import { DomainChipContent, PatternInput } from "./pattern-input"

/**
 * The sites typed in the field: one regular expression, or one or more addresses and wildcard
 * hosts apart by commas, spaces or new lines; and the parts that name no site.
 */
function typedSites(
  draft: string,
  isRegex: boolean,
): { sites: string[]; rejected: string[] } {
  const parts = isRegex ? [draft.trim()] : draft.split(/[\s,，、;；]+/)
  const sites: string[] = []
  const rejected: string[] = []
  for (const part of parts) {
    if (!part) continue
    const site = parseSiteEntry(part, isRegex)
    if (site === null) rejected.push(part)
    else if (!sites.includes(site)) sites.push(site)
  }
  return { sites, rejected }
}

/**
 * The state of a sites editor. `commit` adds the sites typed and gives all the sites; when part
 * of the text names no site, that part stays in the field with an error and it gives null.
 */
export function useSitesEditor(initial: readonly string[]) {
  const [sites, setSites] = useState<string[]>([...initial])
  const [draft, setDraft] = useState("")
  const [draftIsRegex, setDraftIsRegex] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reset = (next: readonly string[]) => {
    setSites([...next])
    setDraft("")
    setDraftIsRegex(false)
    setError(null)
  }

  const commit = (): string[] | null => {
    if (!draft.trim()) return sites
    const typed = typedSites(draft, draftIsRegex)
    const next = [
      ...sites,
      ...typed.sites.filter((site) => !sites.includes(site)),
    ]
    setSites(next)
    setDraft(typed.rejected.join(" "))
    if (typed.rejected.length === 0) {
      setError(null)
      return next
    }
    setError(
      draftIsRegex
        ? t("options.sites.ruleDialog.invalidRegex")
        : t("options.sites.ruleDialog.invalidSite"),
    )
    return null
  }

  return {
    sites,
    setSites,
    draft,
    setDraft: (next: string) => {
      setDraft(next)
      setError(null)
    },
    draftIsRegex,
    setDraftIsRegex: (next: boolean) => {
      setDraftIsRegex(next)
      setError(null)
    },
    error,
    setError,
    reset,
    commit,
  }
}

export type SitesEditorState = ReturnType<typeof useSitesEditor>

/**
 * Sites as chips, with a field that adds what is typed: one site, or several apart by commas or
 * spaces. Enter adds what is typed, and with nothing typed submits the form around it.
 */
export function SitesEditor({
  onEditDefaults,
  id,
  label,
  state,
  noteOf,
}: {
  id: string
  label: string
  onEditDefaults?: () => void
  state: SitesEditorState
  /** A short note shown in a site's chip, such as that the site is listed already. */
  noteOf?: (site: string) => string | null
}) {
  const { sites, setSites, draft, draftIsRegex, error } = state
  return (
    <Field>
      <Label htmlFor={id}>{label}</Label>
      {sites.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {sites.map((site) => (
            <span
              key={site}
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-border/80 bg-background py-0.5 pr-1 pl-2 text-xs font-medium shadow-2xs"
            >
              <span className="inline-flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
                <DomainChipContent entry={site} />
                {noteOf?.(site) && (
                  <span className="text-xs font-normal text-muted-foreground">
                    {noteOf(site)}
                  </span>
                )}
              </span>
              <button
                type="button"
                aria-label={t("options.sites.ruleDialog.removeSite", { site })}
                onClick={() => setSites(sites.filter((kept) => kept !== site))}
                className="rounded-xs p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <XIcon className="size-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <PatternInput
          id={id}
          value={draft}
          isRegex={draftIsRegex}
          onRegexChange={state.setDraftIsRegex}
          onChange={(event) => state.setDraft(event.target.value)}
          onKeyDown={(event) => {
            const addsTyped =
              event.key === "Enter" &&
              !event.nativeEvent.isComposing &&
              draft.trim() !== ""
            if (!addsTyped) return
            event.preventDefault()
            if (onEditDefaults) onEditDefaults()
            else state.commit()
          }}
          placeholder={
            draftIsRegex
              ? t("options.sites.ruleDialog.regexPlaceholder")
              : t("options.sites.ruleDialog.sitePlaceholder")
          }
          aria-invalid={error !== null || undefined}
        />
        <Button
          type="button"
          variant="outline"
          disabled={!draft.trim()}
          onClick={() => (onEditDefaults ? onEditDefaults() : state.commit())}
        >
          {!onEditDefaults && <PlusIcon />}
          {onEditDefaults
            ? t("options.sites.defaults.edit")
            : t("options.sites.ruleDialog.addSite")}
        </Button>
      </div>
      <FieldError className="text-xs">
        {!draftIsRegex && draft.trim() === "*" && !onEditDefaults
          ? t("options.sites.defaults.star")
          : error}
      </FieldError>
    </Field>
  )
}
