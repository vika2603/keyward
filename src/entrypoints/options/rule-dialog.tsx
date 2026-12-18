import { useId, useState } from "react"
import { Button } from "@/components/ui/button"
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
import { t } from "@/lib/i18n"
import type { VaultInfo } from "@/lib/providers/types"
import type { Settings } from "@/lib/settings"
import type { SiteBehavior, SiteRule } from "@/lib/site-rules"
import { BehaviorTags, keptBehavior } from "./behavior-tags"
import { useDialogOpening } from "./parts"
import type { VaultNames } from "./site-rule-names"
import { SitesEditor, useSitesEditor } from "./sites-editor"

/** What the dialog opens on: a saved rule to change, or a new one. */
export type RuleEditing = { rule: SiteRule } | { rule: null }

const MAX_NAME_LENGTH = 200

/** Adds a rule, or changes the one in `editing`, with the sites that take it on. */
export function RuleDialog({
  editing,
  settings,
  vaults,
  vaultNames,
  onClose,
  onSave,
}: {
  editing: RuleEditing | null
  settings: Settings
  vaults: VaultInfo[]
  vaultNames: VaultNames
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
    setName(rule?.name ?? "")
    setNameError(null)
    setBehavior(rule?.behavior ?? {})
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

  const submit = () => {
    const trimmedName = finalName()
    const ruleSites = sites.commit()
    if (!trimmedName || !ruleSites) return
    onSave(
      {
        id: saved?.id ?? crypto.randomUUID(),
        name: trimmedName,
        behavior: keptBehavior(behavior, vaults),
      },
      ruleSites,
    )
    onClose()
  }

  return (
    <Dialog open={editing !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-lg">
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {saved
                ? t("options.sites.ruleDialog.editTitle")
                : t("options.sites.rules.add")}
            </DialogTitle>
            <DialogDescription>
              {t(
                sites.sites.length || sites.draft.trim()
                  ? "options.sites.ruleDialog.description"
                  : "options.sites.ruleDialog.noSites",
              )}
            </DialogDescription>
          </DialogHeader>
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
            noteOf={(site) =>
              behavior.generator &&
              settings.sites.find((entry) => entry.site === site)?.behavior
                .generator
                ? t("options.sites.ruleDialog.ownPassword")
                : null
            }
          />
          <Field>
            <Label>{t("options.sites.ruleDialog.settings")}</Label>
            <BehaviorTags
              behavior={behavior}
              onChange={setBehavior}
              vaults={vaults}
              vaultNames={vaultNames}
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("options.sites.dialog.cancel")}
            </Button>
            <Button type="submit">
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
