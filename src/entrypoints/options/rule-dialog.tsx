import { ChevronRightIcon } from "lucide-react"
import { useId, useState } from "react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { needsSymbols } from "@/lib/generator"
import { t } from "@/lib/i18n"
import type { VaultInfo } from "@/lib/providers/types"
import type { Settings } from "@/lib/settings"
import {
  behaviorForEntry,
  SITE_BEHAVIOR_KEYS,
  type SiteBehavior,
  type SiteRule,
} from "@/lib/site-rules"
import { BehaviorEditor, keptBehavior } from "./behavior-editor"
import { useDialogOpening, useEditorFocus } from "./parts"
import { itemName, type VaultNames } from "./site-rule-names"
import { SitesEditor, useSitesEditor } from "./sites-editor"

/** What the dialog opens on: a saved rule to change, or a new one. */
export type RuleEditing = { rule: SiteRule } | { rule: null; copy?: SiteRule }

const MAX_NAME_LENGTH = 200

/** Adds a rule, or changes the one in `editing`, with the sites that take it on. */
export function RuleDialog({
  editing,
  settings,
  vaults,
  vaultNames,
  onClose,
  saving,
  onSave,
}: {
  editing: RuleEditing | null
  settings: Settings
  vaults: VaultInfo[]
  vaultNames: VaultNames
  saving: boolean
  onClose: () => void
  /** Saves the rule with exactly `ruleSites` taking it on. */
  onSave: (rule: SiteRule, ruleSites: string[]) => void
}) {
  const [name, setName] = useState("")
  const [nameError, setNameError] = useState<string | null>(null)
  const [behavior, setBehavior] = useState<SiteBehavior>({})
  const sites = useSitesEditor([])
  const opened = useDialogOpening(editing, (opening) => {
    const rule = opening.rule
    const copy = "copy" in opening ? opening.copy : undefined
    setName(
      rule?.name ??
        (copy
          ? t("options.sites.copyName", { name: copy.name }).slice(
              0,
              MAX_NAME_LENGTH,
            )
          : ""),
    )
    setNameError(null)
    setBehavior(rule?.behavior ?? copy?.behavior ?? {})
    sites.reset(
      rule
        ? settings.sites
            .filter((entry) => entry.rules.includes(rule.id))
            .map((entry) => entry.site)
        : [],
    )
  })
  const saved = opened?.rule ?? null
  const ids = useId()
  const { focusForm, finalFocus } = useEditorFocus()

  /** The name to save, or null with the error shown; two rules of one name could not be told apart. */
  const finalName = (): string | null => {
    const trimmed = name.trim()
    if (!trimmed) {
      setNameError(t("options.sites.ruleDialog.nameRequired"))
      return null
    }
    const taken = settings.rules.some(
      (rule) => rule.id !== saved?.id && rule.name === trimmed,
    )
    if (taken) {
      setNameError(t("options.sites.ruleDialog.nameTaken", { name: trimmed }))
      return null
    }
    return trimmed
  }

  const invalid = needsSymbols(behavior.generator)
  const submit = () => {
    if (saving || invalid) return
    const trimmedName = finalName()
    const ruleSites = sites.commit()
    if (!trimmedName || !ruleSites) return
    onSave(
      {
        id: saved?.id ?? crypto.randomUUID(),
        ...(saved?.paused ? { paused: true } : {}),
        name: trimmedName,
        behavior: keptBehavior(behavior, vaults),
      },
      ruleSites,
    )
  }

  return (
    <Dialog open={editing !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        finalFocus={finalFocus}
        className="overflow-hidden p-0 sm:max-w-xl"
      >
        <form
          ref={focusForm}
          className="flex max-h-[calc(100svh-2rem)] min-w-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12">
            <DialogTitle>
              {saved
                ? t("options.sites.ruleDialog.editTitle")
                : t("options.sites.rules.add")}
            </DialogTitle>
            <DialogDescription className="sr-only">
              {t("options.sites.ruleDialog.description")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-h-0 flex-col gap-5 overflow-y-auto px-5 py-4">
            <Field>
              <Label htmlFor={`${ids}-name`}>
                {t("options.sites.ruleDialog.name")}
              </Label>
              <Input
                id={`${ids}-name`}
                value={name}
                maxLength={MAX_NAME_LENGTH}
                placeholder={t("options.sites.ruleDialog.namePlaceholder")}
                aria-invalid={nameError !== null || undefined}
                onChange={(event) => {
                  setName(event.target.value)
                  setNameError(null)
                }}
              />
              <FieldError className="text-xs">{nameError}</FieldError>
            </Field>
            <SitesEditor
              id={`${ids}-sites`}
              label={t("options.sites.ruleDialog.sites")}
              state={sites}
              noteOf={(site) => {
                const existing = settings.sites.find(
                  (entry) => entry.site === site,
                )
                if (!existing) return null
                const earlier = saved
                  ? settings.rules.slice(
                      0,
                      settings.rules.findIndex((rule) => rule.id === saved.id),
                    )
                  : settings.rules
                const prior = behaviorForEntry(existing, earlier)
                const conflicts = SITE_BEHAVIOR_KEYS.filter(
                  (key) => behavior[key] !== undefined && prior.sources[key],
                ).map(itemName)
                return conflicts.length
                  ? t("options.sites.ignored", {
                      items: conflicts.join(t("options.sites.value.separator")),
                    })
                  : null
              }}
            />
            {settings.sites.length > 0 && (
              <details className="group/sites -mt-3 text-sm">
                <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md -ml-1 px-1 py-1 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                  <ChevronRightIcon
                    aria-hidden="true"
                    className="size-4 transition-transform group-open/sites:rotate-90 motion-reduce:transition-none"
                  />
                  {t("options.sites.selectSites")}
                </summary>
                <div className="mt-2 max-h-36 overflow-y-auto">
                  {settings.sites.map(({ site }) => (
                    <label
                      key={site}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 hover:bg-muted"
                    >
                      <Checkbox
                        checked={sites.sites.includes(site)}
                        onCheckedChange={(checked) =>
                          sites.setSites(
                            checked
                              ? [...sites.sites, site]
                              : sites.sites.filter((value) => value !== site),
                          )
                        }
                      />
                      <span className="break-all">{site}</span>
                    </label>
                  ))}
                </div>
              </details>
            )}
            <BehaviorEditor
              settings={settings}
              behavior={behavior}
              onChange={setBehavior}
              vaults={vaults}
              vaultNames={vaultNames}
            />
          </div>
          <DialogFooter className="m-0 shrink-0 bg-popover px-5 py-3 sm:flex-row max-sm:flex-row max-sm:justify-end">
            <Button
              type="button"
              disabled={saving}
              variant="outline"
              onClick={onClose}
            >
              {t("options.sites.dialog.cancel")}
            </Button>
            <Button type="submit" disabled={saving || invalid}>
              {saved
                ? t("options.sites.dialog.save")
                : t("options.sites.dialog.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
