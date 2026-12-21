import { PlusIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { callBackground } from "@/background/api"
import { configuredVaults } from "@/components/keyward/configured-vaults"
import { matchNames } from "@/components/keyward/match-names"
import { notifyError, notifyWithUndo } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useSettings } from "@/hooks/use-settings"
import { t } from "@/lib/i18n"
import type { AccountSummary } from "@/lib/providers/bitwarden/bitwarden-provider"
import { type SettingsChange, updateSettings } from "@/lib/settings"
import {
  type SiteEntry,
  type SiteRule,
  setsNothing,
  withRuleSites,
  withSiteEntries,
} from "@/lib/site-rules"
import { DefaultRuleDialog, defaultBehavior } from "./default-rule-dialog"
import {
  EquivalentDomainsCard,
  type EquivalentDomainsEditing,
  groupKey,
} from "./equivalent-domains-card"
import { MatchTest } from "./match-test"
import { Card, ChoiceSelect, Option, PageHeader, Section } from "./parts"
import { RuleDialog, type RuleEditing } from "./rule-dialog"
import { SiteDialog, type SiteEditing } from "./site-dialog"
import { SiteFiles } from "./site-files"
import { SiteLookup } from "./site-lookup"
import { RuleRows, SiteRows } from "./site-rows"
import type { VaultNames } from "./site-rule-names"
import { useDefaultPassword } from "./use-site-password"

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
  const password = useDefaultPassword()
  const [defaultEditing, setDefaultEditing] = useState<ReturnType<
    typeof defaultBehavior
  > | null>(null)
  const [tab, setTab] = useState("websites")
  const [saving, setSaving] = useState(false)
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

  const editDefaults = password
    ? () => setDefaultEditing(defaultBehavior(settings, password))
    : undefined
  const saveVaults = configuredVaults(settings, accounts)
  const vaultNames: VaultNames = new Map(
    saveVaults.map((vault) => [vault.id, vault.label]),
  )

  // Keep the draft open until storage acknowledges the write, including on failure.
  function saveEdit(change: SettingsChange, close: () => void) {
    if (saving) return
    setSaving(true)
    void updateSettings(change)
      .then(close, notifyError)
      .finally(() => setSaving(false))
  }
  const saveSites = (replaced: string | null, entries: SiteEntry[]) =>
    saveEdit(
      ({ sites }) => ({
        sites: withSiteEntries(sites, replaced, entries),
      }),
      () => setSiteEditing(null),
    )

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
    saveEdit(
      ({ rules, sites }) => ({
        rules: rules.some((saved) => saved.id === rule.id)
          ? rules.map((saved) => (saved.id === rule.id ? rule : saved))
          : [...rules, rule],
        sites: withRuleSites(sites, rule.id, ruleSites),
      }),
      () => setRuleEditing(null),
    )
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

  const changeRule = (id: string, action: "toggle" | "up" | "down") => {
    update(({ rules }) => {
      const index = rules.findIndex((rule) => rule.id === id)
      const target = rules[index]
      if (!target) return {}
      const next = rules.slice()
      if (action === "toggle")
        next[index] = { ...target, paused: !target.paused }
      else {
        const to = index + (action === "up" ? -1 : 1)
        if (!next[to]) return {}
        next.splice(index, 1)
        next.splice(to, 0, target)
      }
      return { rules: next }
    })
  }

  return (
    <>
      <div className="flex items-center justify-between">
        <PageHeader title={t("options.sites.title")} />
        <SiteFiles settings={settings} />
      </div>
      <Tabs value={tab} onValueChange={setTab} className="gap-5">
        <TabsList aria-label={t("options.sites.title")} className="h-9 w-full">
          <TabsTrigger value="websites">
            {t("options.sites.sites.title")}
          </TabsTrigger>
          <TabsTrigger value="rules">
            {t("options.sites.rules.title")}
          </TabsTrigger>
          <TabsTrigger value="matching">
            {t("options.sites.matching")}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="websites" keepMounted>
          <SiteLookup
            password={password}
            onEditDefaults={editDefaults}
            settings={settings}
            vaultNames={vaultNames}
            onOpenSite={(entry) => setSiteEditing({ entry })}
            onOpenRule={(rule) => setRuleEditing({ rule })}
            onAddSite={(host) => setSiteEditing({ entry: null, sites: [host] })}
            action={
              <Button
                id="add-site"
                variant="outline"
                className="h-10"
                onClick={() => setSiteEditing({ entry: null, sites: [] })}
              >
                <PlusIcon />
                {t("options.sites.sites.add")}
              </Button>
            }
          >
            {(entries) => (
              <SiteRows
                settings={settings}
                entries={entries}
                vaultNames={vaultNames}
                onEdit={(entry) => setSiteEditing({ entry })}
                onDelete={deleteSite}
              />
            )}
          </SiteLookup>
        </TabsContent>
        <TabsContent value="rules">
          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {t("options.sites.priority")}
            </p>
            <Button
              id="add-rule"
              variant="outline"
              onClick={() => setRuleEditing({ rule: null })}
            >
              <PlusIcon />
              {t("options.sites.rules.add")}
            </Button>
          </div>
          <RuleRows
            settings={settings}
            vaultNames={vaultNames}
            onEdit={(rule) => setRuleEditing({ rule })}
            onCopy={(copy) => setRuleEditing({ rule: null, copy })}
            onDelete={deleteRule}
            onChange={changeRule}
          />
        </TabsContent>
        <TabsContent value="matching" className="space-y-6">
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
            title={t("options.sites.domains.title")}
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  setDomainEditing({ target: "new", chipIndex: null })
                }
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
          <MatchTest settings={settings} />
        </TabsContent>
      </Tabs>
      <DefaultRuleDialog
        editing={defaultEditing}
        settings={settings}
        vaults={saveVaults}
        vaultNames={vaultNames}
        onClose={() => setDefaultEditing(null)}
      />
      <SiteDialog
        onEditDefaults={
          editDefaults &&
          (() => {
            setSiteEditing(null)
            editDefaults()
          })
        }
        editing={siteEditing}
        settings={settings}
        vaults={saveVaults}
        vaultNames={vaultNames}
        saving={saving}
        onClose={() => !saving && setSiteEditing(null)}
        onSave={saveSites}
      />
      <RuleDialog
        editing={ruleEditing}
        settings={settings}
        vaults={saveVaults}
        vaultNames={vaultNames}
        saving={saving}
        onClose={() => !saving && setRuleEditing(null)}
        onSave={saveRule}
      />
    </>
  )
}
