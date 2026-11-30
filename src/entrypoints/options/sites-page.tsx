import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { useId, useState } from "react"
import { providerName } from "@/components/keyward/brand-icon"
import { matchNames } from "@/components/keyward/match-names"
import { Button } from "@/components/ui/button"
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useSettings } from "@/hooks/use-settings"
import { t } from "@/lib/i18n"
import type {
  MatchType,
  RuleProvider,
  SiteBehavior,
  SiteRule,
} from "@/lib/settings"
import { hostOfSavedUri, normalizeGlobHost } from "@/lib/site"
import {
  EquivalentDomainsCard,
  type EquivalentDomainsEditing,
} from "./equivalent-domains-card"
import {
  Card,
  ChoiceSelect,
  nameOf,
  Option,
  PageHeader,
  Section,
  useDialogOpening,
} from "./parts"
import { isRegexPatternValid, PatternInput } from "./pattern-input"

function providerNames(): [RuleProvider, string][] {
  return [
    ["all", t("options.sites.provider.all")],
    ["apple", providerName("apple")],
    ["bitwarden", providerName("bitwarden")],
  ]
}

function behaviorNames(): [SiteBehavior, string][] {
  return [
    ["default", t("options.sites.behavior.default")],
    ["menuOnClick", t("options.sites.behavior.menuOnClick")],
    ["menuOnFocus", t("options.sites.behavior.menuOnFocus")],
    ["menuOff", t("options.sites.behavior.menuOff")],
    ["noSave", t("options.sites.behavior.noSave")],
    ["disabled", t("options.sites.behavior.disabled")],
  ]
}

export function SitesPage() {
  const [settings, update] = useSettings()
  /** The rule the dialog shows, `rule: null` for a new one; null while the dialog is closed. */
  const [ruleDialog, setRuleDialog] = useState<RuleEditing | null>(null)
  /** Active inline editor for an equivalent-domain group; null when viewing only. */
  const [domainEditing, setDomainEditing] =
    useState<EquivalentDomainsEditing | null>(null)
  if (!settings) return null

  /** Saves a rule in place of the one with its ID; matching mode + pattern stays unique. */
  const saveRule = (rule: SiteRule) => {
    const kept = settings.siteRules.filter(
      (saved) =>
        saved.id === rule.id ||
        saved.host !== rule.host ||
        Boolean(saved.isRegex) !== Boolean(rule.isRegex),
    )
    const isSaved = kept.some((saved) => saved.id === rule.id)
    update({
      siteRules: isSaved
        ? kept.map((saved) => (saved.id === rule.id ? rule : saved))
        : [...kept, rule],
    })
  }

  const ruleMatch = (rule: SiteRule) => {
    if (rule.provider === "apple")
      return (
        <span className="text-muted-foreground">
          {t("options.sites.match.bySystem")}
        </span>
      )
    return rule.match === null
      ? t("options.sites.match.defaultWith", {
          match: nameOf(matchNames(), settings.defaultMatch),
        })
      : nameOf(matchNames(), rule.match)
  }

  return (
    <>
      <PageHeader
        title={t("options.sites.title")}
        description={t("options.sites.description")}
      />
      <Card>
        <Option
          name={t("options.sites.defaultMatch.name")}
          description={t("options.sites.defaultMatch.description")}
        >
          <ChoiceSelect
            names={matchNames()}
            value={settings.defaultMatch}
            onChange={(defaultMatch) => update({ defaultMatch })}
            label={t("options.sites.defaultMatch.name")}
          />
        </Option>
      </Card>
      <Section
        title={t("options.sites.rules.title")}
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => setRuleDialog({ rule: null })}
          >
            <PlusIcon />
            {t("options.sites.rules.add")}
          </Button>
        }
      >
        <Card className="overflow-x-auto">
          {settings.siteRules.length ? (
            <Table className="min-w-[540px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="px-4">
                    {t("options.sites.rules.site")}
                  </TableHead>
                  <TableHead className="px-4">
                    {t("options.sites.rules.match")}
                  </TableHead>
                  <TableHead className="px-4">
                    {t("options.sites.rules.provider")}
                  </TableHead>
                  <TableHead className="px-4">
                    {t("options.sites.rules.behavior")}
                  </TableHead>
                  <TableHead className="px-4">
                    <span className="sr-only">
                      {t("options.sites.rules.actions")}
                    </span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {settings.siteRules.map((rule) => {
                  const isGlob =
                    !rule.isRegex && normalizeGlobHost(rule.host) !== null
                  return (
                    <TableRow key={rule.id}>
                      <TableCell className="px-4">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className={
                              rule.isRegex || isGlob ? "font-mono text-xs" : ""
                            }
                          >
                            {rule.host}
                          </span>
                          {rule.isRegex && (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                              {t("options.sites.rules.regexBadge")}
                            </span>
                          )}
                          {isGlob && (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                              {t("options.sites.rules.globBadge")}
                            </span>
                          )}
                        </span>
                      </TableCell>
                      <TableCell className="px-4">{ruleMatch(rule)}</TableCell>
                      <TableCell className="px-4">
                        {nameOf(providerNames(), rule.provider)}
                      </TableCell>
                      <TableCell className="px-4">
                        {nameOf(behaviorNames(), rule.behavior)}
                      </TableCell>
                      <TableCell className="px-4 text-right whitespace-nowrap">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("options.sites.rules.edit", {
                            host: rule.host,
                          })}
                          title={t("options.sites.rules.edit", {
                            host: rule.host,
                          })}
                          onClick={() => setRuleDialog({ rule })}
                        >
                          <PencilIcon />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("options.sites.rules.delete", {
                            host: rule.host,
                          })}
                          onClick={() =>
                            update({
                              siteRules: settings.siteRules.filter(
                                (saved) => saved.id !== rule.id,
                              ),
                            })
                          }
                        >
                          <Trash2Icon />
                        </Button>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          ) : (
            <p className="px-4 py-3 text-sm text-muted-foreground">
              {t("options.sites.rules.empty")}
            </p>
          )}
        </Card>
      </Section>
      <Section
        title={t("options.sites.domains.title")}
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => setDomainEditing({ target: "new", chipIndex: null })}
          >
            <PlusIcon />
            {t("options.sites.domains.add")}
          </Button>
        }
      >
        <p className="text-sm text-muted-foreground">
          {t("options.sites.domains.description")}
        </p>
        <EquivalentDomainsCard
          groups={settings.equivalentDomains}
          editing={domainEditing}
          onStartEdit={setDomainEditing}
          onCloseEdit={() => setDomainEditing(null)}
          onChange={(equivalentDomains) => update({ equivalentDomains })}
        />
      </Section>
      <RuleDialog
        editing={ruleDialog}
        onClose={() => setRuleDialog(null)}
        onSave={saveRule}
      />
    </>
  )
}

interface RuleEditing {
  rule: SiteRule | null
}

/** Adds a site rule, or changes the one in `editing`. */
function RuleDialog({
  editing,
  onClose,
  onSave,
}: {
  editing: RuleEditing | null
  onClose: () => void
  onSave: (rule: SiteRule) => void
}) {
  const [site, setSite] = useState("")
  const [isRegex, setIsRegex] = useState(false)
  const [match, setMatch] = useState<MatchType | "default">("default")
  const [provider, setProvider] = useState<RuleProvider>("all")
  const [behavior, setBehavior] = useState<SiteBehavior>("default")
  const opened = useDialogOpening(editing, ({ rule }) => {
    setSite(rule?.host ?? "")
    setIsRegex(rule?.isRegex === true)
    setMatch(rule?.match ?? "default")
    setProvider(rule?.provider ?? "all")
    setBehavior(rule?.behavior ?? "default")
  })
  const trimmed = site.trim()
  const parsedNormal = isRegex
    ? null
    : (normalizeGlobHost(trimmed) ?? hostOfSavedUri(trimmed))
  const regexValid = isRegex && isRegexPatternValid(trimmed)
  const regexInvalid = isRegex && trimmed.length > 0 && !regexValid
  let validPattern: string | null = parsedNormal
  if (isRegex) validPattern = regexValid ? trimmed : null
  const saved = opened?.rule ?? null
  const ids = useId()

  return (
    <Dialog open={editing !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (!validPattern) return
            onSave({
              id: saved?.id ?? crypto.randomUUID(),
              host: validPattern,
              ...(isRegex ? { isRegex: true } : {}),
              match: match === "default" ? null : match,
              provider,
              behavior,
            })
            onClose()
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {saved
                ? t("options.sites.ruleDialog.editTitle")
                : t("options.sites.rules.add")}
            </DialogTitle>
            <DialogDescription>
              {isRegex
                ? t("options.sites.ruleDialog.regexDescription")
                : t("options.sites.ruleDialog.description")}
            </DialogDescription>
          </DialogHeader>
          <Field>
            <Label htmlFor={`${ids}-site`}>
              {isRegex
                ? t("options.sites.ruleDialog.regexLabel")
                : t("options.sites.rules.site")}
            </Label>
            <PatternInput
              id={`${ids}-site`}
              value={site}
              isRegex={isRegex}
              onRegexChange={setIsRegex}
              onChange={(event) => setSite(event.target.value)}
              placeholder={
                isRegex
                  ? t("options.sites.ruleDialog.regexPlaceholder")
                  : "example.com"
              }
              aria-invalid={regexInvalid || undefined}
              autoFocus
            />
            {regexInvalid && (
              <p className="text-xs text-destructive">
                {t("options.sites.ruleDialog.invalidRegex")}
              </p>
            )}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <Label htmlFor={`${ids}-provider`}>
                {t("options.sites.rules.provider")}
              </Label>
              <ChoiceSelect
                id={`${ids}-provider`}
                names={providerNames()}
                value={provider}
                onChange={setProvider}
                label={t("options.sites.rules.provider")}
                className="w-full"
              />
            </Field>
            <Field>
              <Label htmlFor={`${ids}-match`}>
                {t("options.sites.rules.match")}
              </Label>
              <ChoiceSelect<MatchType | "default">
                id={`${ids}-match`}
                names={[
                  ["default", t("options.sites.match.default")],
                  ...matchNames(),
                ]}
                value={match}
                onChange={setMatch}
                label={t("options.sites.rules.match")}
                className="w-full"
              />
            </Field>
          </div>
          <Field>
            <Label htmlFor={`${ids}-behavior`}>
              {t("options.sites.rules.behavior")}
            </Label>
            <ChoiceSelect
              id={`${ids}-behavior`}
              names={behaviorNames()}
              value={behavior}
              onChange={setBehavior}
              label={t("options.sites.rules.behavior")}
              className="w-full"
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("options.sites.dialog.cancel")}
            </Button>
            <Button type="submit" disabled={!validPattern}>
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
