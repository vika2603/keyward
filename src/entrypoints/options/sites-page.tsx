import { PlusIcon } from "lucide-react"
import { type RefObject, useState } from "react"
import { notifyError, notifyWithUndo } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useSettings } from "@/hooks/use-settings"
import { t } from "@/lib/i18n"
import { type SettingsChange, updateSettings } from "@/lib/settings"
import {
  type SiteEntry,
  type SiteRule,
  setsNothing,
  withRuleSites,
  withSiteEntries,
} from "@/lib/site-rules"
import {
  EquivalentDomains,
  type EquivalentDomainsEditing,
  groupKey,
} from "./equivalent-domains"
import { MatchTest } from "./match-test"
import { OptionGroup, PageHeader } from "./parts"
import { RuleDialog, type RuleEditing } from "./rule-dialog"
import { SiteDialog, type SiteEditing } from "./site-dialog"
import { SiteFiles } from "./site-files"
import { type LookupMemory, SiteLookup } from "./site-lookup"
import { RuleRows, SiteRows } from "./site-rows"
import { useConfiguredVaults } from "./use-vault-accounts"

function deleteWithUndo(
  change: SettingsChange,
  message: string,
  restore: () => void,
) {
  void updateSettings(change).then(
    () => notifyWithUndo(message, restore),
    notifyError,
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

export function SitesPage({
  lookupMemory,
}: {
  lookupMemory?: RefObject<LookupMemory>
}) {
  const [settings, update] = useSettings()
  const [tab, setTab] = useState("websites")
  const [saving, setSaving] = useState(false)
  const { vaults, vaultNames } = useConfiguredVaults(settings?.appleEnabled)
  const [siteEditing, setSiteEditing] = useState<SiteEditing | null>(null)
  const [ruleEditing, setRuleEditing] = useState<RuleEditing | null>(null)
  const [domainEditing, setDomainEditing] =
    useState<EquivalentDomainsEditing | null>(null)

  if (!settings) return null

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
    deleteWithUndo(
      ({ sites }) => ({
        sites: sites.filter((saved) => saved.site !== entry.site),
      }),
      t("options.sites.sites.deleted", { site: entry.site }),
      () => void restoreSite(entry, index),
    )
  }

  const deleteDomainGroup = (group: string[]) => {
    const index = settings.equivalentDomains.indexOf(group)
    const key = groupKey(group)
    deleteWithUndo(
      ({ equivalentDomains }) => ({
        equivalentDomains: equivalentDomains.filter(
          (saved) => groupKey(saved) !== key,
        ),
      }),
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
    deleteWithUndo(
      ({ rules, sites }) => ({
        rules: rules.filter((saved) => saved.id !== rule.id),
        sites: withRuleSites(sites, rule.id, []),
      }),
      t("options.sites.rules.deleted", { rule: rule.name }),
      () => void restoreRule(rule, index, before),
    )
  }

  const changeRule = (id: string, action: "toggle" | "up" | "down") => {
    void update(({ rules }) => {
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
      <PageHeader title={t("options.sites.title")}>
        <SiteFiles />
      </PageHeader>
      <Tabs value={tab} onValueChange={setTab} className="gap-0 first:pt-4">
        <TabsList
          aria-label={t("options.sites.title")}
          className="h-9 w-full max-[360px]:[&>button]:px-1 max-[360px]:[&>button]:text-xs"
        >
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
        <TabsContent value="websites" className="pt-5" keepMounted>
          <SiteLookup
            memory={lookupMemory}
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
            {(entries, fields) => (
              <SiteRows
                fields={fields}
                onAdd={(host) => setSiteEditing({ entry: null, sites: [host] })}
                settings={settings}
                entries={entries}
                vaultNames={vaultNames}
                onEdit={(entry) => setSiteEditing({ entry })}
                onDelete={deleteSite}
              />
            )}
          </SiteLookup>
        </TabsContent>
        <TabsContent value="rules" className="pt-5">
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
        <TabsContent value="matching">
          <OptionGroup
            title={t("options.sites.domains.title")}
            description={t("options.sites.domains.description")}
            action={
              !domainEditing && (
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
              )
            }
          >
            <EquivalentDomains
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
          </OptionGroup>
          <MatchTest settings={settings} />
        </TabsContent>
      </Tabs>
      <SiteDialog
        editing={siteEditing}
        settings={settings}
        vaults={vaults}
        vaultNames={vaultNames}
        saving={saving}
        onClose={() => !saving && setSiteEditing(null)}
        onSave={saveSites}
      />
      <RuleDialog
        editing={ruleEditing}
        settings={settings}
        vaults={vaults}
        vaultNames={vaultNames}
        saving={saving}
        onClose={() => !saving && setRuleEditing(null)}
        onSave={saveRule}
      />
    </>
  )
}
