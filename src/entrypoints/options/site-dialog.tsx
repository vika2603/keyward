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
import { Field } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { needsSymbols } from "@/lib/generator"
import { t } from "@/lib/i18n"
import type { VaultInfo } from "@/lib/providers/types"
import type { Settings } from "@/lib/settings"
import {
  behaviorForEntry,
  behaviorForHost,
  type HostBehavior,
  type SiteBehavior,
  type SiteEntry,
  siteEntryKind,
} from "@/lib/site-rules"
import { BehaviorEditor, keptBehavior } from "./behavior-editor"
import { useDialogOpening, useEditorFocus } from "./parts"
import { behaviorChips, type VaultNames } from "./site-rule-names"
import { SitesEditor, useSitesEditor } from "./sites-editor"

/** What the dialog opens on: a saved site to change, or the sites to add. */
export type SiteEditing =
  | { entry: SiteEntry }
  | { entry: null; sites: string[] }

/**
 * What applies on the sites where the dialog sets nothing: for one host, what its rules, its
 * parent sites and, when it is listed already, its own entry set; otherwise, as a pattern or
 * several sites have no single parent, only what the rules set.
 */
function behaviorWithout(
  settings: Settings,
  editing: SiteEntry | null,
  sites: readonly string[],
  ruleIds: readonly string[],
): HostBehavior {
  const [only] = sites
  if (sites.length !== 1 || !only || siteEntryKind(only) !== "host")
    return behaviorForEntry(
      { site: only ?? "", rules: [...ruleIds], behavior: {} },
      settings.rules,
    )
  const listed = editing
    ? undefined
    : settings.sites.find((entry) => entry.site === only)
  const draft: SiteEntry = {
    site: only,
    rules: [...new Set([...(listed?.rules ?? []), ...ruleIds])],
    behavior: listed?.behavior ?? {},
  }
  const others = settings.sites.filter(
    (entry) => entry.site !== editing?.site && entry.site !== only,
  )
  return behaviorForHost([...others, draft], settings.rules, only)
}

/** Each chip saves a separate site with the same overrides and shared rule links. */
export function SiteDialog({
  editing,
  settings,
  vaults,
  vaultNames,
  onClose,
  saving,
  onSave,
}: {
  editing: SiteEditing | null
  settings: Settings
  vaults: VaultInfo[]
  vaultNames: VaultNames
  saving: boolean
  onClose: () => void
  /** Saves `entries` in place of the site `replaced`, or as added sites when it is null. */
  onSave: (replaced: string | null, entries: SiteEntry[]) => void
}) {
  const editor = useSitesEditor([])
  const [ruleIds, setRuleIds] = useState<string[]>([])
  const [behavior, setBehavior] = useState<SiteBehavior>({})
  const opened = useDialogOpening(editing, (opening) => {
    const entry = opening.entry
    editor.reset(entry ? [entry.site] : opening.sites)
    setRuleIds(entry?.rules ?? [])
    setBehavior(entry?.behavior ?? {})
  })
  const saved = opened?.entry ?? null
  const ids = useId()
  const { focusForm, finalFocus } = useEditorFocus()

  const shownSites = editor.chips.preview
  const inherited = behaviorWithout(settings, saved, shownSites, ruleIds)
  const host =
    shownSites.length === 1 &&
    shownSites[0] &&
    siteEntryKind(shownSites[0]) === "host"
      ? shownSites[0]
      : undefined
  const isListed = (site: string) =>
    settings.sites.some((entry) => entry.site === site)

  const conflict =
    saved && shownSites.find((site) => site !== saved.site && isListed(site))
  const fallback = !editor.draftIsRegex && editor.draft.trim() === "*"
  const invalid = fallback || !!conflict || needsSymbols(behavior.generator)
  const submit = () => {
    if (saving || invalid) return
    const sites = editor.commit()
    if (!sites?.length) return
    if (saved && sites.some((site) => site !== saved.site && isListed(site)))
      return
    const kept = keptBehavior(behavior, vaults)
    const rules = settings.rules
      .map((rule) => rule.id)
      .filter((id) => ruleIds.includes(id))
    onSave(
      saved?.site ?? null,
      sites.map((site) => ({ site, rules, behavior: kept })),
    )
  }

  const toggleRule = (id: string, checked: boolean) =>
    setRuleIds((chosen) =>
      checked
        ? [...chosen.filter((kept) => kept !== id), id]
        : chosen.filter((kept) => kept !== id),
    )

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
                ? t("options.sites.siteDialog.editTitle")
                : t("options.sites.sites.add")}
            </DialogTitle>
            <DialogDescription className="sr-only">
              {t("options.sites.siteDialog.description")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-h-0 flex-col gap-5 overflow-y-auto px-5 py-4">
            <SitesEditor
              id={`${ids}-sites`}
              label={t("options.sites.siteDialog.sites")}
              state={editor}
              noteOf={(site) =>
                !saved && isListed(site)
                  ? t("options.sites.siteDialog.listedNote")
                  : null
              }
            />
            {conflict && (
              <p role="alert" className="-mt-3 text-xs text-destructive">
                {t("options.sites.siteDialog.listed", { site: conflict })}
              </p>
            )}
            {settings.rules.length > 0 && (
              <Field>
                <Label>{t("options.sites.siteDialog.rules")}</Label>
                <div className="flex max-h-36 flex-col gap-0.5 overflow-y-auto">
                  {settings.rules.map((rule) => {
                    const checkboxId = `${ids}-rule-${rule.id}`
                    const chips = behaviorChips(rule.behavior, vaultNames)
                    return (
                      <label
                        key={rule.id}
                        htmlFor={checkboxId}
                        className="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-md px-1.5 py-1.5 text-sm hover:bg-muted/60"
                      >
                        <Checkbox
                          id={checkboxId}
                          checked={ruleIds.includes(rule.id)}
                          onCheckedChange={(checked) =>
                            toggleRule(rule.id, checked === true)
                          }
                        />
                        <span className="min-w-0 truncate font-medium">
                          {rule.name}
                        </span>
                        {rule.paused && (
                          <span className="text-muted-foreground">
                            {t("options.sites.paused")}
                          </span>
                        )}
                        {chips.length > 0 && (
                          <span className="min-w-0 truncate text-xs text-muted-foreground">
                            {chips.join(" · ")}
                          </span>
                        )}
                      </label>
                    )
                  })}
                </div>
              </Field>
            )}
            <BehaviorEditor
              settings={settings}
              behavior={behavior}
              onChange={setBehavior}
              vaults={vaults}
              vaultNames={vaultNames}
              inherited={inherited}
              host={host}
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
            <Button
              type="submit"
              disabled={
                saving ||
                invalid ||
                (!editor.sites.length && !editor.draft.trim())
              }
            >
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
