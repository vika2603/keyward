import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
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
import { Card, moveFocusOffRow } from "./parts"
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

function parseDomainTokens(raw: string): {
  domains: string[]
  hasInvalid: boolean
} {
  const parts = raw
    .split(/[\s,，、;；]+/)
    .map((entry) => entry.trim())
    .filter(Boolean)
  const domains: string[] = []
  let hasInvalid = false
  for (const part of parts) {
    const parsed = parseDomainEntry(part, false)
    if (!parsed) {
      hasInvalid = true
      continue
    }
    if (!domains.includes(parsed)) domains.push(parsed)
  }
  return { domains, hasInvalid }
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

/**
 * What adding typed text to a group gives: the group's entries after it, the message to show, and
 * whether the typed text is used up. A regex is added whole; other text may name several domains.
 */
interface Addition {
  domains: string[]
  feedback: string | null
  clearsDraft: boolean
}

function duplicateAddition(domains: string[], duplicate: string): Addition {
  return {
    domains,
    feedback: t("options.sites.domainDialog.duplicate", {
      domain: displayLabelOf(duplicate),
    }),
    clearsDraft: true,
  }
}

function regexAddition(text: string, current: string[]): Addition {
  const parsed = parseDomainEntry(text, true)
  if (!parsed)
    return {
      domains: current,
      feedback: t("options.sites.ruleDialog.invalidRegex"),
      clearsDraft: false,
    }
  if (current.includes(parsed)) return duplicateAddition(current, parsed)
  return { domains: [...current, parsed], feedback: null, clearsDraft: true }
}

function domainsAddition(text: string, current: string[]): Addition {
  const parsed = parseDomainTokens(text)
  if (parsed.domains.length === 0)
    return {
      domains: current,
      feedback: t("options.sites.domainDialog.invalid"),
      clearsDraft: false,
    }
  const added = parsed.domains.filter((domain) => !current.includes(domain))
  if (added.length === 0)
    return duplicateAddition(current, parsed.domains[0] ?? text)
  return {
    domains: [...current, ...added],
    feedback: parsed.hasInvalid
      ? t("options.sites.domainDialog.invalid")
      : null,
    clearsDraft: true,
  }
}

/** Inline editor for one equivalent-domain group: click any chip to edit it in place. */
function InlineGroupEditor({
  initialDomains,
  initialChipIndex,
  isNew,
  onSave,
  onCancel,
}: {
  initialDomains: string[]
  initialChipIndex: number | null
  isNew: boolean
  onSave: (group: string[]) => void
  onCancel: () => void
}) {
  const [domains, setDomains] = useState<string[]>(initialDomains)
  const chips = useDomainChips(
    domains,
    setDomains,
    parseDomainEntry,
    initialChipIndex === null ? undefined : initialDomains[initialChipIndex],
  )
  const [addDraft, setAddDraft] = useState("")
  const [addRegex, setAddRegex] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)

  const commitAddDraft = (raw: string, currentDomains = domains): string[] => {
    const trimmed = raw.trim()
    if (!trimmed) return currentDomains
    const addition = addRegex
      ? regexAddition(trimmed, currentDomains)
      : domainsAddition(trimmed, currentDomains)
    if (addition.domains !== currentDomains) setDomains(addition.domains)
    if (addition.clearsDraft) setAddDraft("")
    setFeedback(addition.feedback)
    return addition.domains
  }

  const pendingAdd = (() => {
    const trimmed = addDraft.trim()
    if (!trimmed) return []
    if (addRegex) {
      const parsed = parseDomainEntry(trimmed, true)
      return parsed ? [parsed] : []
    }
    return parseDomainTokens(trimmed).domains
  })()
  const previewDomains = [...new Set([...chips.preview, ...pendingAdd])]
  const savable = canSaveDomainGroup(previewDomains)

  const handleSave = () => {
    const afterChip = chips.commit()
    if (afterChip === null) return
    const finalDomains = commitAddDraft(addDraft, afterChip)
    if (!canSaveDomainGroup(finalDomains)) {
      setFeedback(t("options.sites.domainDialog.needTwo"))
      return
    }
    onSave(finalDomains)
  }

  return (
    <div className="flex flex-col gap-3 border-t bg-muted/20 px-5 py-3 first:border-t-0">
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
              commitAddDraft(next)
              return
            }
            setAddDraft(next)
            if (feedback) setFeedback(null)
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === "Enter" && addDraft.trim()) {
              event.preventDefault()
              commitAddDraft(addDraft)
            } else if (event.key === "Escape") {
              event.preventDefault()
              onCancel()
            }
          }}
          placeholder={
            addRegex
              ? t("options.sites.ruleDialog.regexPlaceholder")
              : t("options.sites.domainDialog.placeholder")
          }
          aria-invalid={Boolean(feedback) || undefined}
          autoFocus={initialChipIndex === null}
        />
        <Button
          type="button"
          variant="outline"
          disabled={!addDraft.trim()}
          onClick={() => commitAddDraft(addDraft)}
        >
          <PlusIcon />
          {t("options.sites.domainDialog.addDomain")}
        </Button>
      </div>

      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-xs text-destructive">{feedback ?? ""}</p>
        <div className="flex shrink-0 gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onCancel}>
            {t("options.sites.dialog.cancel")}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!savable}
            onClick={handleSave}
          >
            {isNew
              ? t("options.sites.dialog.add")
              : t("options.sites.dialog.save")}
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

/** Card listing equivalent domain groups with inline editing for rows and individual domain chips. */
export function EquivalentDomainsCard({
  groups,
  editing,
  onStartEdit,
  onCloseEdit,
  onChange,
  onDelete,
}: {
  groups: string[][]
  editing: EquivalentDomainsEditing | null
  onStartEdit: (next: EquivalentDomainsEditing) => void
  onCloseEdit: () => void
  onChange: (edit: (current: string[][]) => string[][]) => void
  /** Deletes a group, which the user can undo. */
  onDelete: (group: string[]) => void
}) {
  const saveGroup = (target: string, group: string[]) => {
    onChange((current) =>
      target === "new"
        ? [...current, group]
        : current.map((saved) => (groupKey(saved) === target ? group : saved)),
    )
    onCloseEdit()
  }

  return (
    <Card>
      {groups.length === 0 && editing?.target !== "new" && (
        <p className="px-5 py-3 text-sm text-muted-foreground">
          {t("options.sites.domains.empty")}
        </p>
      )}
      {groups.map((group) => {
        const key = groupKey(group)
        if (editing?.target === key) {
          return (
            <InlineGroupEditor
              key={`edit-${key}`}
              initialDomains={group}
              initialChipIndex={editing.chipIndex}
              isNew={false}
              onSave={(next) => saveGroup(key, next)}
              onCancel={onCloseEdit}
            />
          )
        }
        return (
          <div
            key={key}
            data-domain-group
            className="flex items-center justify-between gap-3 border-t py-3 pr-3.5 pl-5 first:border-t-0"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {group.map((domain, chipIndex) => (
                <button
                  key={domain}
                  type="button"
                  title={t("options.sites.domains.editChip")}
                  onClick={() => onStartEdit({ target: key, chipIndex })}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-muted/40 px-2 py-0.5 text-xs font-medium transition-colors hover:border-border hover:bg-muted"
                >
                  <DomainChipContent entry={domain} />
                </button>
              ))}
            </div>
            <div className="flex shrink-0 gap-0.5">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("options.sites.domains.edit")}
                title={t("options.sites.domains.edit")}
                onClick={() => onStartEdit({ target: key, chipIndex: null })}
              >
                <PencilIcon />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("options.sites.domains.delete")}
                title={t("options.sites.domains.delete")}
                onClick={(event) => {
                  moveFocusOffRow(
                    event.currentTarget.closest<HTMLElement>(
                      "[data-domain-group]",
                    ),
                  )
                  onDelete(group)
                }}
              >
                <Trash2Icon />
              </Button>
            </div>
          </div>
        )
      })}
      {editing?.target === "new" && (
        <InlineGroupEditor
          initialDomains={[]}
          initialChipIndex={null}
          isNew
          onSave={(next) => saveGroup("new", next)}
          onCancel={onCloseEdit}
        />
      )}
    </Card>
  )
}
