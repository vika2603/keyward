import {
  ChevronDownIcon,
  ChevronRightIcon,
  GlobeIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { Fragment, type ReactNode, useId, useRef, useState } from "react"
import { BreakAfterDots } from "@/components/keyward/break-after-dots"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { GeneratorOptions } from "@/lib/generator"
import { t } from "@/lib/i18n"
import { equivalentDomainsOf } from "@/lib/matching"
import { type Settings, siteSettingsOf, updateSettings } from "@/lib/settings"
import { normalizeSiteInput } from "@/lib/site"
import {
  type BehaviorSource,
  explainHost,
  preferPattern,
  SITE_BEHAVIOR_KEYS,
  type SiteBehaviorKey,
  type SiteEntry,
  type SiteRule,
  tiedPatterns,
} from "@/lib/site-rules"
import { cn } from "@/lib/utils"
import { DefaultRuleDialog } from "./default-rule-dialog"
import {
  effectiveValueName,
  generatorSummary,
  itemName,
  sourceName,
  type VaultNames,
} from "./site-rule-names"
import { useDefaultPassword, useSitePassword } from "./use-site-password"

const ROW =
  "grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-3 border-t px-4 py-2 text-sm first:border-t-0"

function PreferPattern({
  host,
  pattern,
  before,
}: {
  host: string
  pattern: string
  before: string
}) {
  const [open, setOpen] = useState(false)
  const label = t("options.sites.lookup.prefer")
  return (
    <>
      <Button
        variant="ghost"
        size="xs"
        className="text-brand-ink"
        onClick={() => setOpen(true)}
      >
        {label}
      </Button>
      <ConfirmDialog
        open={open}
        title={t("options.sites.lookup.preferTitle", { pattern })}
        description={t("options.sites.lookup.preferDescription")}
        confirmLabel={label}
        confirmVariant="default"
        onClose={() => setOpen(false)}
        onConfirm={() =>
          void updateSettings(({ sites }) => ({
            sites: preferPattern(sites, host, pattern, before),
          })).catch(notifyError)
        }
      />
    </>
  )
}

/** One line of the lookup: an item, its value on the site, and where it is set. */
function LookupRow({
  host,
  name,
  value,
  source,
  builtIn,
  onOpenSource,
  alternatives,
}: {
  host: string
  name: string
  value: string
  builtIn: boolean
  source: BehaviorSource | null
  onOpenSource: (source: BehaviorSource) => void
  alternatives?: { source: BehaviorSource; value: string }[]
}) {
  const [expanded, setExpanded] = useState(false)
  const canExpand = !!alternatives?.length
  const sourceLink = (origin: BehaviorSource) => (
    <button
      type="button"
      onClick={() => onOpenSource(origin)}
      aria-label={sourceName(origin)}
      className="min-w-0 text-left text-muted-foreground underline-offset-4 [overflow-wrap:anywhere] hover:text-foreground hover:underline"
      title={sourceName(origin)}
    >
      <BreakAfterDots
        text={
          origin.rule && origin.site.site === host
            ? origin.rule.name
            : sourceName(origin)
        }
      />
    </button>
  )
  return (
    <>
      <div className={ROW}>
        {canExpand ? (
          <button
            type="button"
            className="flex items-center gap-1 text-left font-medium hover:text-brand-ink"
            aria-expanded={expanded}
            aria-label={t("options.sites.lookup.priority", { name })}
            onClick={() => setExpanded(!expanded)}
          >
            {name}
            <ChevronDownIcon
              className={cn(
                "size-3.5 shrink-0 text-muted-foreground",
                expanded && "rotate-180",
              )}
            />
          </button>
        ) : (
          <span className="text-muted-foreground">{name}</span>
        )}
        <span
          className={cn("break-words", !source && !builtIn && "col-span-2")}
        >
          {value}
        </span>
        {source && sourceLink(source)}
        {builtIn && (
          <span className="text-muted-foreground">
            {t("popup.generator.builtIn")}
          </span>
        )}
      </div>
      {expanded && canExpand && (
        <fieldset
          aria-label={t("options.sites.lookup.overridden")}
          className={cn(ROW, "items-start bg-muted/40 text-muted-foreground")}
        >
          <span>{t("options.sites.lookup.overridden")}</span>
          <div className="col-span-2 grid grid-cols-subgrid items-center gap-y-2">
            {alternatives.map((other, index) => (
              <Fragment
                key={JSON.stringify([
                  other.source.site.site,
                  other.source.rule?.id,
                ])}
              >
                <span className="break-words">{other.value}</span>
                <div className="flex min-w-0 flex-wrap items-center gap-x-1">
                  {sourceLink(other.source)}
                  {source &&
                    alternatives[index - 1]?.source.site !==
                      other.source.site &&
                    tiedPatterns(
                      host,
                      source.site.site,
                      other.source.site.site,
                    ) && (
                      <PreferPattern
                        host={host}
                        pattern={other.source.site.site}
                        before={source.site.site}
                      />
                    )}
                </div>
              </Fragment>
            ))}
          </div>
        </fieldset>
      )}
    </>
  )
}

/** Shows what applies on a web address the user types: each item's value and where it is set. */
export function SiteLookup({
  settings,
  vaultNames,
  onOpenSite,
  action,
  children,
  onOpenRule,
  onMatching,
  onAddSite,
}: {
  settings: Settings
  vaultNames: VaultNames
  onOpenSite: (entry: SiteEntry) => void
  action?: ReactNode
  children?: (entries: SiteEntry[]) => ReactNode
  onOpenRule: (rule: SiteRule) => void
  onMatching: () => void
  onAddSite: (host: string) => void
}) {
  const [input, setInput] = useState(
    () => new URLSearchParams(location.hash.split("?")[1]).get("host") ?? "",
  )
  const field = useRef<HTMLInputElement>(null)
  const clear = () => {
    setInput("")
    field.current?.focus()
  }
  const id = useId()
  const typed = input.trim()
  const host = typed ? (normalizeSiteInput(typed)?.hostname ?? null) : null
  const matches = typed
    ? settings.sites.filter((entry) =>
        entry.site.toLowerCase().includes(typed.toLowerCase()),
      )
    : settings.sites
  const exact = matches.some((entry) => entry.site === host)
  const partial =
    !exact &&
    matches.some((entry) => entry.site.startsWith(typed.toLowerCase()))
  const lookup = partial ? null : host
  const invalid =
    typed !== "" && host === null && !matches.length && /[%\s:/]/.test(typed)
  const invalidId = `${id}-invalid`
  const password = useDefaultPassword()
  const [editing, setEditing] = useState<GeneratorOptions | null>(null)
  const editDefaults = () => {
    if (password) setEditing(password)
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="relative">
            <label htmlFor={id} className="sr-only">
              {t("options.sites.lookup.label")}
            </label>
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id={id}
              ref={field}
              value={input}
              onKeyDown={(event) => {
                if (
                  event.key === "Escape" &&
                  !event.nativeEvent.isComposing &&
                  input
                ) {
                  event.preventDefault()
                  clear()
                }
              }}
              onChange={(event) => setInput(event.target.value)}
              placeholder={t("options.sites.lookup.placeholder")}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? invalidId : undefined}
              className="h-10 px-9"
            />
            {input && (
              <button
                type="button"
                aria-label={t("options.sites.lookup.clear")}
                className="absolute top-1/2 right-1 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                onClick={clear}
              >
                <XIcon className="size-4" aria-hidden="true" />
              </button>
            )}
          </div>
          {invalid && (
            <p id={invalidId} className="mt-1.5 text-xs text-destructive">
              {t("options.sites.lookup.invalid")}
            </p>
          )}
        </div>
        {!lookup && action}
      </div>
      {!typed && (
        <button
          type="button"
          className="flex min-h-12 items-center gap-2 rounded-xl border bg-card px-4 py-3 text-left text-sm hover:bg-muted/50"
          disabled={!password}
          onClick={editDefaults}
        >
          <GlobeIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="shrink-0 font-medium">
            {t("options.sites.lookup.general")}
          </span>
          <span className="ml-auto truncate text-muted-foreground">
            {password &&
              t("options.sites.chip.generator", {
                summary: generatorSummary(password),
              })}
          </span>
          <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
        </button>
      )}
      {!lookup && !invalid && children?.(matches)}
      {lookup && (
        <LookupResult
          host={lookup}
          onOpenSite={onOpenSite}
          settings={settings}
          vaultNames={vaultNames}
          onOpenSource={({ site, rule }) =>
            rule ? onOpenRule(rule) : onOpenSite(site)
          }
          onAddSite={onAddSite}
          defaults={password}
          onEditDefaults={password ? editDefaults : undefined}
        />
      )}
      <DefaultRuleDialog
        editing={editing}
        settings={settings}
        onMatching={onMatching}
        vaultNames={vaultNames}
        onClose={() => setEditing(null)}
      />
    </div>
  )
}

function LookupResult({
  host,
  defaults,
  onEditDefaults,
  settings,
  vaultNames,
  onOpenSource,
  onOpenSite,
  onAddSite,
}: {
  host: string
  defaults: GeneratorOptions | null
  onEditDefaults?: () => void
  settings: Settings
  vaultNames: VaultNames
  onOpenSource: (source: BehaviorSource) => void
  onOpenSite: (entry: SiteEntry) => void
  onAddSite: (host: string) => void
}) {
  const { behavior, sources, overridden } = explainHost(
    settings.sites,
    settings.rules,
    host,
  )
  const site = siteSettingsOf(settings, behavior)
  const { password, limits } = useSitePassword(host, defaults, site.generator)
  const hasSource = (key: SiteBehaviorKey) =>
    !!sources[key] || (key === "generator" && !!limits)
  // Only the domains the settings join; Apple's list of shared sites is not set here.
  const ownList = new Set(equivalentDomainsOf(host, []))
  const equivalent = equivalentDomainsOf(
    host,
    settings.equivalentDomains,
  ).filter((domain) => !ownList.has(domain))
  const covered = SITE_BEHAVIOR_KEYS.some(hasSource) || equivalent.length > 0
  const listed = settings.sites.find((entry) => entry.site === host)
  const [showGeneral, setShowGeneral] = useState(false)
  const general = SITE_BEHAVIOR_KEYS.filter((key) => !hasSource(key))
  const target = settings.defaultSaveTarget
  const displayed = {
    ...site,
    generator: password,
    saveTargets:
      !site.saveTargets.length && target && vaultNames.has(target)
        ? [target]
        : site.saveTargets,
  }
  const row = (key: SiteBehaviorKey) => (
    <LookupRow
      key={host + key}
      host={host}
      name={itemName(key)}
      value={effectiveValueName(key, displayed, vaultNames)}
      builtIn={key === "generator" && !!limits}
      source={sources[key] ?? null}
      alternatives={
        sources[key]
          ? overridden(key).map((layer) => ({
              source: layer.source,
              value: effectiveValueName(
                key,
                siteSettingsOf(settings, layer.behavior),
                vaultNames,
              ),
            }))
          : undefined
      }
      onOpenSource={onOpenSource}
    />
  )

  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2 bg-muted/30 px-4 py-2">
        <span className="text-sm">
          {covered ? (
            <span className="font-medium">
              <BreakAfterDots text={host} />
            </span>
          ) : (
            <span className="text-muted-foreground">
              <BreakAfterDots text={t("options.sites.lookup.none", { host })} />
            </span>
          )}
        </span>
        {listed ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenSite(listed)}
          >
            {t("options.sites.edit")}
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="h-auto min-h-7 max-w-full min-w-0 shrink py-1 text-left whitespace-normal"
            onClick={() => onAddSite(host)}
          >
            <PlusIcon />
            <span className="min-w-0">
              <BreakAfterDots
                text={t("options.sites.lookup.addSite", { host })}
              />
            </span>
          </Button>
        )}
      </div>
      <div>
        {equivalent.length > 0 && (
          <div className={ROW}>
            <span className="text-muted-foreground">
              {t("options.sites.domains.title")}
            </span>
            <span className="col-span-2 break-words">
              {equivalent.join(t("options.sites.domains.separator"))}
            </span>
          </div>
        )}
        {SITE_BEHAVIOR_KEYS.filter(hasSource).map(row)}
        {general.length > 0 && (
          <div className="flex flex-wrap items-center border-t pr-3 first:border-t-0">
            <button
              type="button"
              aria-expanded={showGeneral}
              onClick={() => setShowGeneral((shown) => !shown)}
              className="flex flex-1 items-center gap-1.5 px-4 py-3 text-left text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:bg-muted/50 focus-visible:text-foreground"
            >
              <ChevronDownIcon
                className={cn(
                  "size-3.5 transition-transform",
                  showGeneral && "rotate-180",
                )}
              />
              {showGeneral
                ? t("options.sites.lookup.hideGeneral")
                : t("options.sites.lookup.showGeneral", {
                    count: general.length,
                  })}
            </button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!onEditDefaults}
              onClick={onEditDefaults}
            >
              {t("options.sites.defaults.edit")}
            </Button>
          </div>
        )}
        {showGeneral && general.map(row)}
      </div>
    </div>
  )
}
