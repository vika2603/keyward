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
import { notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import * as Collapsible from "@/components/ui/collapsible"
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
import { inPanel } from "./navigation"
import { FieldFixSwitch, SavedFields, useFieldGroups } from "./saved-fields"
import {
  effectiveValueName,
  itemName,
  sourceName,
  type VaultNames,
} from "./site-rule-names"
import { useSitePreview } from "./use-site-preview"

const ROW =
  "grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-3 py-3 text-sm @max-[500px]/settings:grid-cols-2 @max-[500px]/settings:gap-y-1 @max-[500px]/settings:[&>:last-child]:col-span-2"
const DIVIDED = "border-t first:border-t-0"

function PreferPattern(props: {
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
        title={t("options.sites.lookup.preferTitle", {
          pattern: props.pattern,
        })}
        description={t("options.sites.lookup.preferDescription")}
        confirmLabel={label}
        confirmVariant="default"
        onClose={() => setOpen(false)}
        onConfirm={() =>
          void updateSettings(({ sites }) => ({
            sites: preferPattern(
              sites,
              props.host,
              props.pattern,
              props.before,
            ),
          })).catch(notifyError)
        }
      />
    </>
  )
}

/** One line of the lookup: an item, its value on the site, and where it is set. */
function LookupRow(props: {
  host: string
  name: string
  value: string
  builtIn: boolean
  source: BehaviorSource | null
  onOpenSource: (source: BehaviorSource) => void
  alternatives?: { source: BehaviorSource; value: string }[]
}) {
  const { source, onOpenSource, alternatives } = props
  const [expanded, setExpanded] = useState(false)
  const canExpand = !!alternatives?.length
  const sourceLink = (origin: BehaviorSource) => (
    <button
      type="button"
      onClick={() => onOpenSource(origin)}
      aria-label={sourceName(origin)}
      className="min-w-0 text-left text-[13px] leading-5 text-muted-foreground underline-offset-4 [overflow-wrap:anywhere] hover:text-brand-ink hover:underline"
      title={sourceName(origin)}
    >
      <BreakAfterDots
        text={
          origin.site.site === props.host
            ? (origin.rule?.name ?? t("options.sites.direct"))
            : sourceName(origin)
        }
      />
    </button>
  )
  return (
    <Collapsible.Root
      open={canExpand && expanded}
      onOpenChange={setExpanded}
      className={DIVIDED}
    >
      <div className={ROW}>
        {canExpand ? (
          <Collapsible.Trigger
            className="flex items-center gap-1 text-left font-medium hover:text-brand-ink"
            aria-label={t("options.sites.lookup.priority", {
              name: props.name,
            })}
          >
            {props.name}
            <ChevronDownIcon
              className={cn(
                "size-3.5 shrink-0 text-muted-foreground transition-transform",
                expanded && "rotate-180",
              )}
            />
          </Collapsible.Trigger>
        ) : (
          <span className="text-muted-foreground">{props.name}</span>
        )}
        <span
          className={cn(
            "break-words font-medium",
            !source && !props.builtIn && "col-span-2",
          )}
        >
          {props.value}
        </span>
        {source && sourceLink(source)}
        {props.builtIn && (
          <span className="text-muted-foreground">
            {t("popup.generator.builtIn")}
          </span>
        )}
      </div>
      <Collapsible.Content>
        <fieldset
          aria-label={t("options.sites.lookup.overridden")}
          className={cn(ROW, "items-start border-t text-muted-foreground")}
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
                      props.host,
                      source.site.site,
                      other.source.site.site,
                    ) && (
                      <PreferPattern
                        host={props.host}
                        pattern={other.source.site.site}
                        before={source.site.site}
                      />
                    )}
                </div>
              </Fragment>
            ))}
          </div>
        </fieldset>
      </Collapsible.Content>
    </Collapsible.Root>
  )
}

/** Kept in memory only while Settings is open. Never retain a pasted URL's path or query. */
export type LookupMemory = { host: string; expanded: boolean }

/** Shows what applies on a web address the user types: each item's value and where it is set. */
export function SiteLookup(props: {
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
  const { onOpenSite, children, onOpenRule, memory } = props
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
    ? props.settings.sites.filter((entry) =>
        entry.site.toLowerCase().includes(typed.toLowerCase()),
      )
    : props.settings.sites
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
              placeholder={t(
                inPanel
                  ? "options.sites.lookup.label"
                  : "options.sites.lookup.placeholder",
              )}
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
        {!lookup && props.action}
      </div>
      {!lookup && !invalid && children?.(matches, matchingFields)}
      {lookup && (
        <LookupResult
          host={lookup}
          fields={groups.get(lookup)}
          onOpenSite={onOpenSite}
          settings={props.settings}
          vaultNames={props.vaultNames}
          onOpenSource={({ site, rule }) =>
            rule ? onOpenRule(rule) : onOpenSite(site)
          }
          onAddSite={props.onAddSite}
          showGeneral={showGeneral}
          onToggleGeneral={() => setShowGeneral((shown) => !shown)}
        />
      )}
    </div>
  )
}

function LookupResult(props: {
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
  const { host, settings, onOpenSite, onAddSite } = props
  const { behavior, sources, overridden } = explainHost(
    settings.sites,
    settings.rules,
    host,
  )
  const { effective, limits } = useSitePreview(
    settings,
    behavior,
    props.vaultNames,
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
      value={effectiveValueName(key, effective, props.vaultNames)}
      builtIn={builtIn(key)}
      source={sources[key] ?? null}
      alternatives={
        sources[key]
          ? overridden(key).map((layer) => ({
              source: layer.source,
              value: effectiveValueName(
                key,
                siteSettingsOf(settings, layer.behavior),
                props.vaultNames,
              ),
            }))
          : undefined
      }
      onOpenSource={props.onOpenSource}
    />
  )

  return (
    <div className="border-b">
      <div className="flex min-h-15 items-center justify-between gap-3 py-3">
        <h2 className="min-w-0 text-[17px] font-semibold tracking-tight">
          <BreakAfterDots text={host} />
        </h2>
        <Button
          variant="outline"
          size="sm"
          aria-description={host}
          onClick={() => (listed ? onOpenSite(listed) : onAddSite(host))}
        >
          {!listed && <PlusIcon />}
          {t(listed ? "options.sites.edit" : "options.sites.sites.add")}
        </Button>
      </div>
      <SavedFields fields={props.fields} />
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
          <Collapsible.Root
            open={props.showGeneral}
            onOpenChange={props.onToggleGeneral}
            className={DIVIDED}
          >
            <Collapsible.Trigger className="flex w-full items-center gap-1.5 py-3 text-left text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:bg-muted/50 focus-visible:text-foreground">
              <ChevronDownIcon
                className={cn(
                  "size-3.5 transition-transform",
                  props.showGeneral && "rotate-180",
                )}
              />
              {props.showGeneral
                ? t("options.sites.lookup.hideGeneral")
                : t("options.sites.lookup.showGeneral", {
                    count: general.length,
                  })}
            </Collapsible.Trigger>
            <Collapsible.Content>
              <div className="border-t">{general.map(row)}</div>
            </Collapsible.Content>
          </Collapsible.Root>
        )}
      </div>
    </div>
  )
}
