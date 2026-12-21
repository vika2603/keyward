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
import { Label } from "@/components/ui/label"
import { needsSymbols } from "@/lib/generator"
import { t } from "@/lib/i18n"
import type { VaultInfo } from "@/lib/providers/types"
import type { Settings } from "@/lib/settings"
import { parseRegexDomainEntry } from "@/lib/site"
import {
  behaviorForEntry,
  behaviorForHost,
  type HostBehavior,
  parseSiteEntry,
  type SiteBehavior,
  type SiteEntry,
  siteEntryKind,
} from "@/lib/site-rules"
import { BehaviorEditor, keptBehavior } from "./behavior-editor"
import { useDialogOpening } from "./parts"
import { PatternInput } from "./pattern-input"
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

/** The text a saved site shows in the field: a regular expression without its slashes. */
function draftOf(site: string): { text: string; isRegex: boolean } {
  const pattern = parseRegexDomainEntry(site)
  return pattern === null
    ? { text: site, isRegex: false }
    : { text: pattern, isRegex: true }
}

/**
 * The site the field names for a saved one. Left as it was, it stays the saved site even where
 * typed anew it would not pass, such as a single-label host kept from an earlier version.
 */
function editedSiteOf(
  saved: SiteEntry,
  text: string,
  isRegex: boolean,
): string | null {
  const shown = draftOf(saved.site)
  const isUnchanged = text.trim() === shown.text && isRegex === shown.isRegex
  return isUnchanged ? saved.site : parseSiteEntry(text, isRegex)
}

/**
 * Adds sites, or changes the one in `editing`: the rules it takes on and the items it sets
 * itself. A site added that is listed already takes the dialog's rules and items as well.
 */
export function SiteDialog({
  onEditDefaults,
  editing,
  settings,
  vaults,
  vaultNames,
  onClose,
  saving,
  onSave,
}: {
  onEditDefaults?: () => void
  editing: SiteEditing | null
  settings: Settings
  vaults: VaultInfo[]
  vaultNames: VaultNames
  saving: boolean
  onClose: () => void
  /** Saves `entries` in place of the site `replaced`, or as added sites when it is null. */
  onSave: (replaced: string | null, entries: SiteEntry[]) => void
}) {
  const newSites = useSitesEditor([])
  const [siteText, setSiteText] = useState("")
  const [siteIsRegex, setSiteIsRegex] = useState(false)
  const [siteError, setSiteError] = useState<string | null>(null)
  const [ruleIds, setRuleIds] = useState<string[]>([])
  const [behavior, setBehavior] = useState<SiteBehavior>({})
  const opened = useDialogOpening(editing, (opening) => {
    const entry = opening.entry
    newSites.reset(entry ? [] : opening.sites)
    const draft = draftOf(entry?.site ?? "")
    setSiteText(draft.text)
    setSiteIsRegex(draft.isRegex)
    setSiteError(null)
    setRuleIds(entry?.rules ?? [])
    setBehavior(entry?.behavior ?? {})
  })
  const saved = opened?.entry ?? null
  const ids = useId()

  const editedSite = saved ? editedSiteOf(saved, siteText, siteIsRegex) : null
  const shownSites = saved ? [editedSite ?? saved.site] : newSites.sites
  const inherited = behaviorWithout(settings, saved, shownSites, ruleIds)
  const host =
    shownSites.length === 1 &&
    shownSites[0] &&
    siteEntryKind(shownSites[0]) === "host"
      ? shownSites[0]
      : undefined
  const isListed = (site: string) =>
    settings.sites.some((entry) => entry.site === site)

  /** The sites to save, or null with the error shown. */
  const finalSites = (): string[] | null => {
    if (!saved) {
      const sites = newSites.commit()
      return sites?.length ? sites : null
    }
    if (editedSite === null) {
      setSiteError(
        siteIsRegex
          ? t("options.sites.ruleDialog.invalidRegex")
          : t("options.sites.ruleDialog.invalidSite"),
      )
      return null
    }
    if (editedSite !== saved.site && isListed(editedSite)) {
      setSiteError(t("options.sites.siteDialog.listed", { site: editedSite }))
      return null
    }
    return [editedSite]
  }

  const fallback =
    !saved && !newSites.draftIsRegex && newSites.draft.trim() === "*"
  const canRedirect =
    fallback &&
    !newSites.sites.length &&
    !ruleIds.length &&
    !Object.keys(behavior).length
  const invalid = fallback || needsSymbols(behavior.generator)
  const submit = () => {
    if (saving || invalid) return
    const sites = finalSites()
    if (!sites) return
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
      <DialogContent className="overflow-hidden p-0 sm:max-w-xl">
        <form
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
            {saved ? (
              <Field>
                <Label htmlFor={`${ids}-site`}>
                  {t("options.sites.siteDialog.site")}
                </Label>
                <PatternInput
                  id={`${ids}-site`}
                  value={siteText}
                  isRegex={siteIsRegex}
                  onRegexChange={(next) => {
                    setSiteIsRegex(next)
                    setSiteError(null)
                  }}
                  onChange={(event) => {
                    setSiteText(event.target.value)
                    setSiteError(null)
                  }}
                  placeholder={
                    siteIsRegex
                      ? t("options.sites.ruleDialog.regexPlaceholder")
                      : t("options.sites.ruleDialog.sitePlaceholder")
                  }
                  aria-invalid={siteError !== null || undefined}
                />
                <FieldError className="text-xs">{siteError}</FieldError>
              </Field>
            ) : (
              <SitesEditor
                id={`${ids}-sites`}
                label={t("options.sites.siteDialog.sites")}
                state={newSites}
                onEditDefaults={canRedirect ? onEditDefaults : undefined}
                noteOf={(site) =>
                  isListed(site)
                    ? t("options.sites.siteDialog.listedNote")
                    : null
                }
              />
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
                (!saved &&
                  newSites.sites.length === 0 &&
                  !newSites.draft.trim())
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
