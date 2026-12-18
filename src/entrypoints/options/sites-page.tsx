import { LayersIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { type ReactNode, useEffect, useState } from "react"
import { callBackground } from "@/background/api"
import { configuredVaults } from "@/components/keyward/configured-vaults"
import { matchNames } from "@/components/keyward/match-names"
import { notifyError, notifyWithUndo } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import { useSettings } from "@/hooks/use-settings"
import { t } from "@/lib/i18n"
import type { AccountSummary } from "@/lib/providers/bitwarden/bitwarden-provider"
import { updateSettings } from "@/lib/settings"
import {
  type SiteEntry,
  type SiteRule,
  setsNothing,
  withRuleSites,
  withSiteEntries,
} from "@/lib/site-rules"
import {
  EquivalentDomainsCard,
  type EquivalentDomainsEditing,
  groupKey,
} from "./equivalent-domains-card"
import {
  Card,
  ChoiceSelect,
  moveFocusOffRow,
  Option,
  PageHeader,
  Section,
} from "./parts"
import { DomainChipContent } from "./pattern-input"
import { RuleDialog, type RuleEditing } from "./rule-dialog"
import { SiteDialog, type SiteEditing } from "./site-dialog"
import { SiteLookup } from "./site-lookup"
import { behaviorChips, type VaultNames } from "./site-rule-names"

function SiteChip({ site }: { site: string }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border/70 bg-muted/40 px-2 py-0.5 text-xs font-medium [overflow-wrap:anywhere]">
      <DomainChipContent entry={site} />
    </span>
  )
}

function BehaviorChips({ chips }: { chips: readonly string[] }) {
  return chips.map((chip) => (
    <span
      key={chip}
      className="rounded-md bg-secondary px-1.5 py-0.5 text-xs text-secondary-foreground"
    >
      {chip}
    </span>
  ))
}

function NothingSet() {
  return (
    <span className="text-xs text-muted-foreground">
      {t("options.sites.nothingSet")}
    </span>
  )
}

/** A row of a list, with buttons to change or delete what it shows. */
function ListRow({
  children,
  label,
  editLabel,
  deleteLabel,
  onEdit,
  onDelete,
}: {
  children: ReactNode
  label: string
  editLabel: string
  deleteLabel: string
  onEdit: () => void
  onDelete: () => void
}) {
  return (
    <li
      aria-label={label}
      className="flex items-start justify-between gap-3 border-t px-4 py-3 first:border-t-0"
    >
      <div className="flex min-w-0 flex-col gap-2">{children}</div>
      <div className="flex shrink-0 gap-0.5">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={editLabel}
          title={editLabel}
          onClick={onEdit}
        >
          <PencilIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={deleteLabel}
          title={deleteLabel}
          onClick={(event) => {
            moveFocusOffRow(event.currentTarget.closest("li"))
            onDelete()
          }}
        >
          <Trash2Icon />
        </Button>
      </div>
    </li>
  )
}

/** A site: the rules it takes on, which open on a click, and what it sets itself. */
function SiteRow({
  entry,
  rules,
  vaultNames,
  onEdit,
  onDelete,
  onOpenRule,
}: {
  entry: SiteEntry
  rules: readonly SiteRule[]
  vaultNames: VaultNames
  onEdit: () => void
  onDelete: () => void
  onOpenRule: (rule: SiteRule) => void
}) {
  const taken = rules.filter((rule) => entry.rules.includes(rule.id))
  const chips = behaviorChips(entry.behavior, vaultNames)
  return (
    <ListRow
      label={entry.site}
      editLabel={t("options.sites.sites.edit", { site: entry.site })}
      deleteLabel={t("options.sites.sites.delete", { site: entry.site })}
      onEdit={onEdit}
      onDelete={onDelete}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <SiteChip site={entry.site} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {taken.map((rule) => (
          <button
            key={rule.id}
            type="button"
            onClick={() => onOpenRule(rule)}
            className="inline-flex items-center gap-1 rounded-md border border-border/80 px-1.5 py-0.5 text-xs font-medium transition-colors hover:bg-muted"
          >
            <LayersIcon className="size-3 text-muted-foreground" />
            {rule.name}
          </button>
        ))}
        <BehaviorChips chips={chips} />
        {taken.length === 0 && chips.length === 0 && <NothingSet />}
      </div>
    </ListRow>
  )
}

/** A rule: its name, what it sets, and the sites that take it on. */
function RuleRow({
  rule,
  sites,
  vaultNames,
  onEdit,
  onDelete,
}: {
  rule: SiteRule
  sites: readonly SiteEntry[]
  vaultNames: VaultNames
  onEdit: () => void
  onDelete: () => void
}) {
  const chips = behaviorChips(rule.behavior, vaultNames)
  const using = sites.filter((entry) => entry.rules.includes(rule.id))
  return (
    <ListRow
      label={rule.name}
      editLabel={t("options.sites.rules.edit", { rule: rule.name })}
      deleteLabel={t("options.sites.rules.delete", { rule: rule.name })}
      onEdit={onEdit}
      onDelete={onDelete}
    >
      <span className="inline-flex items-center gap-1.5 text-sm font-medium">
        <LayersIcon className="size-3.5 text-muted-foreground" />
        {rule.name}
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        {chips.length ? <BehaviorChips chips={chips} /> : <NothingSet />}
      </div>
      {using.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {using.map((entry) => (
            <SiteChip key={entry.site} site={entry.site} />
          ))}
        </div>
      )}
    </ListRow>
  )
}

/** Puts a deleted group of equivalent domains back where it was, unless a group took its domains since. */
async function restoreDomainGroup(
  group: string[],
  index: number,
): Promise<void> {
  await updateSettings(({ equivalentDomains }) => {
    const taken = equivalentDomains.some((saved) =>
      saved.some((domain) => group.includes(domain)),
    )
    if (taken) return {}
    return {
      equivalentDomains: [
        ...equivalentDomains.slice(0, index),
        group,
        ...equivalentDomains.slice(index),
      ],
    }
  }).catch(notifyError)
}

/** Puts a deleted site back where it was, unless it has been added again since. */
async function restoreSite(entry: SiteEntry, index: number): Promise<void> {
  await updateSettings(({ sites }) => {
    if (sites.some((saved) => saved.site === entry.site)) return {}
    return {
      sites: [...sites.slice(0, index), entry, ...sites.slice(index)],
    }
  }).catch(notifyError)
}

/**
 * Puts a deleted rule back where it was, on the sites still listed that took it on, and puts
 * back the sites `before` the deletion that went with it as they set nothing else.
 */
async function restoreRule(
  rule: SiteRule,
  index: number,
  before: readonly SiteEntry[],
): Promise<void> {
  await updateSettings(({ rules, sites }) => {
    if (rules.some((saved) => saved.id === rule.id)) return {}
    const restored = [...sites]
    const ruleSites: string[] = []
    before.forEach((entry, at) => {
      if (!entry.rules.includes(rule.id)) return
      ruleSites.push(entry.site)
      const otherRules = entry.rules.filter((id) => id !== rule.id)
      const wentWithRule = setsNothing({ ...entry, rules: otherRules })
      const isListed = restored.some((saved) => saved.site === entry.site)
      if (wentWithRule && !isListed) restored.splice(at, 0, entry)
    })
    const listed = ruleSites.filter((site) =>
      restored.some((entry) => entry.site === site),
    )
    return {
      rules: [...rules.slice(0, index), rule, ...rules.slice(index)],
      sites: withRuleSites(restored, rule.id, listed),
    }
  }).catch(notifyError)
}

export function SitesPage() {
  const [settings, update] = useSettings()
  const [accounts, setAccounts] = useState<AccountSummary[]>([])
  const [siteEditing, setSiteEditing] = useState<SiteEditing | null>(null)
  const [ruleEditing, setRuleEditing] = useState<RuleEditing | null>(null)
  const [domainEditing, setDomainEditing] =
    useState<EquivalentDomainsEditing | null>(null)

  useEffect(() => {
    callBackground("bitwarden.accounts", null)
      .then(setAccounts)
      .catch(() => {})
  }, [])

  if (!settings) return null

  const saveVaults = configuredVaults(settings, accounts)
  const vaultNames: VaultNames = new Map(
    saveVaults.map((vault) => [vault.id, vault.label]),
  )

  const saveSites = (replaced: string | null, entries: SiteEntry[]) =>
    update(({ sites }) => ({
      sites: withSiteEntries(sites, replaced, entries),
    }))

  const deleteSite = (entry: SiteEntry) => {
    const index = settings.sites.indexOf(entry)
    update(({ sites }) => ({
      sites: sites.filter((saved) => saved.site !== entry.site),
    }))
    notifyWithUndo(
      t("options.sites.sites.deleted", { site: entry.site }),
      () => void restoreSite(entry, index),
    )
  }

  const deleteDomainGroup = (group: string[]) => {
    const index = settings.equivalentDomains.indexOf(group)
    const key = groupKey(group)
    update(({ equivalentDomains }) => ({
      equivalentDomains: equivalentDomains.filter(
        (saved) => groupKey(saved) !== key,
      ),
    }))
    notifyWithUndo(
      t("options.sites.domains.deleted"),
      () => void restoreDomainGroup(group, index),
    )
  }

  const saveRule = (rule: SiteRule, ruleSites: string[]) => {
    update(({ rules, sites }) => ({
      rules: rules.some((saved) => saved.id === rule.id)
        ? rules.map((saved) => (saved.id === rule.id ? rule : saved))
        : [...rules, rule],
      sites: withRuleSites(sites, rule.id, ruleSites),
    }))
  }

  const deleteRule = (rule: SiteRule) => {
    const index = settings.rules.indexOf(rule)
    const before = settings.sites
    update(({ rules, sites }) => ({
      rules: rules.filter((saved) => saved.id !== rule.id),
      sites: withRuleSites(sites, rule.id, []),
    }))
    notifyWithUndo(
      t("options.sites.rules.deleted", { rule: rule.name }),
      () => void restoreRule(rule, index, before),
    )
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
      <Section title={t("options.sites.lookup.title")}>
        <SiteLookup
          settings={settings}
          vaultNames={vaultNames}
          onOpenSite={(entry) => setSiteEditing({ entry })}
          onOpenRule={(rule) => setRuleEditing({ rule })}
          onAddSite={(host) => setSiteEditing({ entry: null, sites: [host] })}
        />
      </Section>
      <Section
        title={t("options.sites.sites.title")}
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => setSiteEditing({ entry: null, sites: [] })}
          >
            <PlusIcon />
            {t("options.sites.sites.add")}
          </Button>
        }
      >
        <Card>
          {settings.sites.length ? (
            <ul>
              {settings.sites.map((entry) => (
                <SiteRow
                  key={entry.site}
                  entry={entry}
                  rules={settings.rules}
                  vaultNames={vaultNames}
                  onEdit={() => setSiteEditing({ entry })}
                  onDelete={() => deleteSite(entry)}
                  onOpenRule={(rule) => setRuleEditing({ rule })}
                />
              ))}
            </ul>
          ) : (
            <p className="px-4 py-3 text-sm text-muted-foreground">
              {t("options.sites.sites.empty")}
            </p>
          )}
        </Card>
      </Section>
      <Section
        title={t("options.sites.rules.title")}
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => setRuleEditing({ rule: null })}
          >
            <PlusIcon />
            {t("options.sites.rules.add")}
          </Button>
        }
      >
        <Card>
          {settings.rules.length ? (
            <ul>
              {settings.rules.map((rule) => (
                <RuleRow
                  key={rule.id}
                  rule={rule}
                  sites={settings.sites}
                  vaultNames={vaultNames}
                  onEdit={() => setRuleEditing({ rule })}
                  onDelete={() => deleteRule(rule)}
                />
              ))}
            </ul>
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
          onChange={(edit) =>
            update(({ equivalentDomains }) => ({
              equivalentDomains: edit(equivalentDomains),
            }))
          }
          onDelete={deleteDomainGroup}
        />
      </Section>
      <SiteDialog
        editing={siteEditing}
        settings={settings}
        vaults={saveVaults}
        vaultNames={vaultNames}
        onClose={() => setSiteEditing(null)}
        onSave={saveSites}
      />
      <RuleDialog
        editing={ruleEditing}
        settings={settings}
        vaults={saveVaults}
        vaultNames={vaultNames}
        onClose={() => setRuleEditing(null)}
        onSave={saveRule}
      />
    </>
  )
}
