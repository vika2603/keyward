import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { Button, ToolButton } from "@/components/ui/button"
import { t } from "@/lib/i18n"
import {
  formatRegexDomainEntry,
  hostOfSavedUri,
  isValidRegex,
  normalizeSharingGlob,
  parseRegexDomainEntry,
  siteDomainOf,
} from "@/lib/site"
import { DomainChips, useDomainChips } from "./domain-chips"
import { moveFocusOffRow } from "./parts"
import { DomainChipContent, PatternInput } from "./pattern-input"

function parseDomainEntry(raw: string, regexMode: boolean): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (regexMode) {
    const stripped = parseRegexDomainEntry(trimmed) ?? trimmed
    return isValidRegex(stripped) ? formatRegexDomainEntry(stripped) : null
  }
  const regexPattern = parseRegexDomainEntry(trimmed)
  if (regexPattern !== null) return formatRegexDomainEntry(regexPattern)
  if (/[*?]/.test(trimmed)) return normalizeSharingGlob(trimmed)
  const host = hostOfSavedUri(trimmed)
  return host ? siteDomainOf(host) : null
}

function parseDraft(raw: string, regex: boolean) {
  const tokens = regex ? [raw.trim()] : raw.split(/[\s,，、;；]+/)
  const domains = new Set<string>()
  const rejected: string[] = []
  for (const token of tokens) {
    if (!token) continue
    const domain = parseDomainEntry(token, regex)
    if (domain) domains.add(domain)
    else rejected.push(token)
  }
  return { domains: [...domains], rejected: rejected.join(" ") }
}

function canSaveDomainGroup(entries: readonly string[]): boolean {
  if (entries.length >= 2) return true
  return entries.some(
    (entry) =>
      parseRegexDomainEntry(entry) !== null ||
      normalizeSharingGlob(entry) !== null,
  )
}

function displayLabelOf(entry: string): string {
  return parseRegexDomainEntry(entry) ?? entry
}

/** Inline editor for one equivalent-domain group: click any chip to edit it in place. */
function InlineGroupEditor(props: {
  initialDomains: string[]
  initialChipIndex: number | null
  onSave: (group: string[]) => void
  onCancel: () => void
}) {
  const [domains, setDomains] = useState<string[]>(props.initialDomains)
  const chips = useDomainChips(
    domains,
    setDomains,
    parseDomainEntry,
    props.initialChipIndex === null
      ? undefined
      : props.initialDomains[props.initialChipIndex],
  )
  const [addDraft, setAddDraft] = useState("")
  const [addRegex, setAddRegex] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)

  const pending = parseDraft(addDraft, addRegex)
  const preview = [...new Set([...chips.preview, ...pending.domains])]

  function commitDraft(raw: string, current = domains) {
    const { domains: typed, rejected } = parseDraft(raw, addRegex)
    const next = [...new Set([...current, ...typed])]
    setDomains(next)
    setAddDraft(rejected)
    chips.input.current?.focus()
    if (rejected) {
      setFeedback(
        t(
          addRegex
            ? "options.sites.ruleDialog.invalidRegex"
            : "options.sites.domainDialog.invalid",
        ),
      )
      return null
    }
    if (typed[0] && next.length === current.length) {
      setFeedback(
        t("options.sites.domainDialog.duplicate", {
          domain: displayLabelOf(typed[0]),
        }),
      )
      return null
    }
    setFeedback(null)
    return next
  }

  function handleSave() {
    const current = chips.commit()
    if (!current) return
    const group = commitDraft(addDraft, current)
    if (!group) return
    if (!canSaveDomainGroup(group)) {
      setFeedback(t("options.sites.domainDialog.needTwo"))
      return
    }
    props.onSave(group)
  }

  return (
    <div className="flex flex-col gap-3 py-4">
      <DomainChips chips={chips} />
      <div className="flex gap-2">
        <PatternInput
          ref={chips.input}
          value={addDraft}
          isRegex={addRegex}
          onRegexChange={(next) => {
            setAddRegex(next)
            setFeedback(null)
          }}
          onChange={(event) => {
            const next = event.target.value
            if (!addRegex && /[,，、\n]/.test(next)) {
              commitDraft(next)
              return
            }
            setAddDraft(next)
            if (feedback) setFeedback(null)
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === "Enter" && addDraft.trim()) {
              event.preventDefault()
              commitDraft(addDraft)
            } else if (event.key === "Escape") {
              event.preventDefault()
              if (addDraft) {
                setAddDraft("")
                setFeedback(null)
              } else props.onCancel()
            }
          }}
          aria-label={t("options.sites.domains.title")}
          placeholder={
            addRegex
              ? t("options.sites.ruleDialog.regexPlaceholder")
              : t("options.sites.domainDialog.placeholder")
          }
          aria-invalid={Boolean(feedback) || undefined}
          autoFocus={props.initialChipIndex === null}
        />
        <Button
          type="button"
          variant="outline"
          disabled={!addDraft.trim()}
          onClick={() => commitDraft(addDraft)}
        >
          <PlusIcon />
          {t("options.sites.dialog.addToList")}
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        {feedback && (
          <p
            role="alert"
            className="min-w-0 text-xs text-destructive [overflow-wrap:anywhere]"
          >
            {feedback}
          </p>
        )}
        <div className="ml-auto flex shrink-0 gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={props.onCancel}
          >
            {t("options.sites.dialog.cancel")}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!canSaveDomainGroup(preview)}
            onClick={handleSave}
          >
            {t("options.sites.domainDialog.save")}
          </Button>
        </div>
      </div>
    </div>
  )
}

export interface EquivalentDomainsEditing {
  /** The edited group by its `groupKey`, which holds while other groups come and go, or a new one. */
  target: string | "new"
  chipIndex: number | null
}

/** A group's key: a group has two domains or more, so it never reads "new". */
export function groupKey(group: readonly string[]): string {
  return group.join("\n")
}

export function EquivalentDomains(props: {
  groups: string[][]
  editing: EquivalentDomainsEditing | null
  onStartEdit: (next: EquivalentDomainsEditing) => void
  onCloseEdit: () => void
  onChange: (edit: (current: string[][]) => string[][]) => void
  /** Deletes a group, which the user can undo. */
  onDelete: (group: string[]) => void
}) {
  const { editing } = props
  const saveGroup = (target: string, group: string[]) => {
    props.onChange((current) =>
      target === "new"
        ? [...current, group]
        : current.map((saved) => (groupKey(saved) === target ? group : saved)),
    )
    props.onCloseEdit()
  }

  return (
    <div className="divide-y">
      {props.groups.length === 0 && editing?.target !== "new" && (
        <p className="py-3 text-sm text-muted-foreground">
          {t("options.sites.domains.empty")}
        </p>
      )}
      {props.groups.map((group) => {
        const key = groupKey(group)
        if (editing?.target === key) {
          return (
            <InlineGroupEditor
              key={`edit-${key}`}
              initialDomains={group}
              initialChipIndex={editing.chipIndex}
              onSave={(next) => saveGroup(key, next)}
              onCancel={props.onCloseEdit}
            />
          )
        }
        return (
          <fieldset
            key={key}
            data-domain-group
            disabled={!!editing}
            className="flex min-w-0 items-center justify-between gap-3 py-3 disabled:opacity-60"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {group.map((domain, chipIndex) => (
                <button
                  key={domain}
                  type="button"
                  title={t("options.sites.domains.editChip")}
                  onClick={() => props.onStartEdit({ target: key, chipIndex })}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-muted/60 px-2 py-1 text-left text-sm font-medium [overflow-wrap:anywhere] hover:bg-muted hover:text-brand-ink"
                >
                  <DomainChipContent entry={domain} />
                </button>
              ))}
            </div>
            <div className="flex shrink-0 gap-0.5">
              <ToolButton
                actionLabel={t("options.sites.domains.edit")}
                onClick={() =>
                  props.onStartEdit({ target: key, chipIndex: null })
                }
              >
                <PencilIcon />
              </ToolButton>
              <ToolButton
                actionLabel={t("options.sites.domains.delete")}
                onClick={(event) => {
                  moveFocusOffRow(
                    event.currentTarget.closest<HTMLElement>(
                      "[data-domain-group]",
                    ),
                  )
                  props.onDelete(group)
                }}
              >
                <Trash2Icon />
              </ToolButton>
            </div>
          </fieldset>
        )
      })}
      {editing?.target === "new" && (
        <InlineGroupEditor
          initialDomains={[]}
          initialChipIndex={null}
          onSave={(next) => saveGroup("new", next)}
          onCancel={props.onCloseEdit}
        />
      )}
    </div>
  )
}
