import { ChevronDownIcon, PlusIcon, SearchIcon, XIcon } from "lucide-react"
import {
  Fragment,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react"
import { BreakAfterDots } from "@/components/keyward/break-after-dots"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { InlineButton } from "@/components/keyward/inline-button"
import { notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { appendsCode } from "@/lib/appended-code"
import { t } from "@/lib/i18n"
import { equivalentDomainsOf } from "@/lib/matching"
import type { SavedField } from "@/lib/saved-fields"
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
import { Card } from "./parts"
import { FieldFixSwitch, SavedFields, useFieldGroups } from "./saved-fields"
import {
  effectiveValueName,
  itemName,
  sourceName,
  type VaultNames,
} from "./site-rule-names"
import { useSitePreview } from "./use-site-preview"

const ROW =
  "grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-3 px-5 py-2 text-sm"
const DIVIDED = "border-t first:border-t-0"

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
    <Collapsible
      open={canExpand && expanded}
      onOpenChange={setExpanded}
      className={DIVIDED}
    >
      <div className={ROW}>
        {canExpand ? (
          <CollapsibleTrigger
            className="flex items-center gap-1 text-left font-medium hover:text-brand-ink"
            aria-label={t("options.sites.lookup.priority", { name })}
          >
            {name}
            <ChevronDownIcon
              className={cn(
                "size-3.5 shrink-0 text-muted-foreground transition-transform",
                expanded && "rotate-180",
              )}
            />
          </CollapsibleTrigger>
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
      <CollapsibleContent>
        <fieldset
          aria-label={t("options.sites.lookup.overridden")}
          className={cn(
            ROW,
            "items-start border-t bg-muted/40 text-muted-foreground",
          )}
        >
          <span>{t("options.sites.lookup.overridden")}</span>
          <div className="col-span-2 grid grid-cols-subgrid items-center gap-y-2">
            {alternatives?.map((other, index) => (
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
      </CollapsibleContent>
    </Collapsible>
  )
}

/** Kept in memory only while Settings is open. Never retain a pasted URL's path or query. */
export type LookupMemory = { host: string; expanded: boolean }

/** Shows what applies on a web address the user types: each item's value and where it is set. */
export function SiteLookup({
  settings,
  vaultNames,
  onOpenSite,
  action,
  children,
  onOpenRule,
  memory,
  onAddSite,
}: {
  settings: Settings
  vaultNames: VaultNames
  onOpenSite: (entry: SiteEntry) => void
  action?: ReactNode
  children?: (
    entries: SiteEntry[],
    fields: Map<string, SavedField[]>,
  ) => ReactNode
  onOpenRule: (rule: SiteRule) => void
  memory?: RefObject<LookupMemory>
  onAddSite: (host: string) => void
}) {
  const [input, setInput] = useState(
    () =>
      new URLSearchParams(location.hash.split("?")[1]).get("host") ??
      memory?.current.host ??
      "",
  )
  const [showGeneral, setShowGeneral] = useState(
    () => memory?.current.expanded ?? false,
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
  const groups = useFieldGroups()
  const matchingFields = typed
    ? new Map(
        [...groups].filter(([name]) => name.includes(typed.toLowerCase())),
      )
    : groups
  const exact =
    matches.some((entry) => entry.site === host) || (!!host && groups.has(host))
  const partial =
    !exact &&
    (matches.some((entry) => entry.site.startsWith(typed.toLowerCase())) ||
      [...matchingFields.keys()].some((name) =>
        name.startsWith(typed.toLowerCase()),
      ))
  const lookup = partial ? null : host
  useEffect(() => {
    if (memory)
      memory.current = { host: lookup ?? "", expanded: !!lookup && showGeneral }
  }, [memory, lookup, showGeneral])
  const invalid =
    typed !== "" && host === null && !matches.length && /[%\s:/]/.test(typed)
  const invalidId = `${id}-invalid`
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
              className="h-10 bg-card px-9 dark:bg-card"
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
      {!lookup && !invalid && children?.(matches, matchingFields)}
      {lookup && (
        <LookupResult
          host={lookup}
          fields={groups.get(lookup)}
          onOpenSite={onOpenSite}
          settings={settings}
          vaultNames={vaultNames}
          onOpenSource={({ site, rule }) =>
            rule ? onOpenRule(rule) : onOpenSite(site)
          }
          onAddSite={onAddSite}
          showGeneral={showGeneral}
          onToggleGeneral={() => setShowGeneral((shown) => !shown)}
        />
      )}
    </div>
  )
}

function LookupResult({
  host,
  fields,
  showGeneral,
  onToggleGeneral,
  settings,
  vaultNames,
  onOpenSource,
  onOpenSite,
  onAddSite,
}: {
  host: string
  fields?: SavedField[]
  showGeneral: boolean
  onToggleGeneral: () => void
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
  const { effective, limits } = useSitePreview(
    settings,
    behavior,
    vaultNames,
    host,
  )
  const builtIn = (key: SiteBehaviorKey) =>
    (key === "generator" && !!limits) ||
    (key === "autoSubmit" && !sources[key] && appendsCode(host))
  const hasSource = (key: SiteBehaviorKey) => !!sources[key] || builtIn(key)
  // Only the domains the settings join; Apple's list of shared sites is not set here.
  const ownList = new Set(equivalentDomainsOf(host, []))
  const equivalent = equivalentDomainsOf(
    host,
    settings.equivalentDomains,
  ).filter((domain) => !ownList.has(domain))
  const listed = settings.sites.find((entry) => entry.site === host)
  const general = SITE_BEHAVIOR_KEYS.filter((key) => !hasSource(key))
  const row = (key: SiteBehaviorKey) => (
    <LookupRow
      key={host + key}
      host={host}
      name={itemName(key)}
      value={effectiveValueName(key, effective, vaultNames)}
      builtIn={builtIn(key)}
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
    <Card>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-5 py-2">
        <span className="text-sm font-medium">
          <BreakAfterDots text={host} />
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
          <InlineButton
            className="h-auto min-h-7 max-w-full min-w-0 shrink py-1 text-left whitespace-normal"
            onClick={() => onAddSite(host)}
          >
            <PlusIcon />
            <span className="min-w-0">
              <BreakAfterDots
                text={t("options.sites.lookup.addSite", { host })}
              />
            </span>
          </InlineButton>
        )}
      </div>
      <SavedFields fields={fields} />
      <div>
        {equivalent.length > 0 && (
          <div className={cn(ROW, DIVIDED)}>
            <span className="text-muted-foreground">
              {t("options.sites.domains.title")}
            </span>
            <span className="col-span-2 break-words">
              {equivalent.join(t("options.sites.domains.separator"))}
            </span>
          </div>
        )}
        <FieldFixSwitch host={host} className={cn(ROW, DIVIDED)} />
        {SITE_BEHAVIOR_KEYS.filter(hasSource).map(row)}
        {general.length > 0 && (
          <Collapsible
            open={showGeneral}
            onOpenChange={onToggleGeneral}
            className={DIVIDED}
          >
            <CollapsibleTrigger className="flex w-full items-center gap-1 px-5 py-3 text-left text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:bg-muted/50 focus-visible:text-foreground">
              {showGeneral
                ? t("options.sites.lookup.hideGeneral")
                : t("options.sites.lookup.showGeneral", {
                    count: general.length,
                  })}
              <ChevronDownIcon
                className={cn(
                  "size-3.5 transition-transform",
                  showGeneral && "rotate-180",
                )}
              />
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="border-t">{general.map(row)}</div>
            </CollapsibleContent>
          </Collapsible>
        )}
      </div>
    </Card>
  )
}
