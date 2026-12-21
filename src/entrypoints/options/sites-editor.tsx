import { PlusIcon } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Field, FieldError } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { t } from "@/lib/i18n"
import { parseSiteEntry } from "@/lib/site-rules"
import { DomainChips, useDomainChips } from "./domain-chips"
import { PatternInput } from "./pattern-input"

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
  const chips = useDomainChips(sites, setSites, parseSiteEntry)
  const [draft, setDraft] = useState("")
  const [draftIsRegex, setDraftIsRegex] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reset = (next: readonly string[]) => {
    chips.cancel()
    setSites([...next])
    setDraft("")
    setDraftIsRegex(false)
    setError(null)
  }

  const commit = (): string[] | null => {
    const current = chips.commit()
    if (!current || !draft.trim()) return current
    const typed = typedSites(draft, draftIsRegex)
    const next = [
      ...current,
      ...typed.sites.filter((site) => !current.includes(site)),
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
    chips,
    setSites(next: string[]) {
      if (chips.edit && !next.includes(chips.edit.entry)) chips.cancel()
      setError(null)
      setSites(next)
    },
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
  id,
  label,
  state,
  noteOf,
}: {
  id: string
  label: string
  state: SitesEditorState
  /** A short note shown in a site's chip, such as that the site is listed already. */
  noteOf?: (site: string) => string | null
}) {
  const { chips, draft, draftIsRegex, error } = state
  const wildcard = !draftIsRegex && draft.trim() === "*"
  return (
    <Field>
      <Label htmlFor={id}>{label}</Label>
      <DomainChips chips={chips} noteOf={noteOf} />
      <div className="flex gap-2">
        <PatternInput
          ref={chips.input}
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
            if (!wildcard) state.commit()
          }}
          placeholder={
            draftIsRegex
              ? t("options.sites.ruleDialog.regexPlaceholder")
              : t("options.sites.ruleDialog.sitePlaceholder")
          }
          aria-invalid={wildcard || error !== null || undefined}
        />
        <Button
          type="button"
          variant="outline"
          disabled={!draft.trim() || wildcard}
          onClick={() => {
            if (state.commit()) chips.input.current?.focus()
          }}
        >
          <PlusIcon />
          {t("options.sites.ruleDialog.addSite")}
        </Button>
      </div>
      <FieldError className="text-xs">
        {wildcard ? t("options.sites.defaults.star") : error}
      </FieldError>
    </Field>
  )
}
