import { ChevronDownIcon, PlusIcon, SearchIcon, XIcon } from "lucide-react"
import { useId, useRef, useState } from "react"
import { BreakAfterDots } from "@/components/keyward/break-after-dots"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { t } from "@/lib/i18n"
import { equivalentDomainsOf } from "@/lib/matching"
import { type Settings, siteSettingsFor } from "@/lib/settings"
import { normalizeSiteInput } from "@/lib/site"
import {
  type BehaviorSource,
  behaviorForHost,
  SITE_BEHAVIOR_KEYS,
  type SiteEntry,
  type SiteRule,
  sitesForHost,
} from "@/lib/site-rules"
import { cn } from "@/lib/utils"
import {
  effectiveValueName,
  itemName,
  sourceName,
  type VaultNames,
} from "./site-rule-names"

const ROW =
  "grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-3 border-t px-4 py-2 text-sm first:border-t-0"

/** One line of the lookup: an item, its value on the site, and where it is set. */
function LookupRow({
  name,
  value,
  source,
  onOpenSource,
}: {
  name: string
  value: string
  /** Null for the general settings. */
  source: BehaviorSource | null
  onOpenSource: (source: BehaviorSource) => void
}) {
  return (
    <div className={ROW}>
      <span className="text-muted-foreground">{name}</span>
      <span className="break-words">{value}</span>
      {source ? (
        <button
          type="button"
          onClick={() => onOpenSource(source)}
          className="truncate text-left text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          title={sourceName(source)}
        >
          {sourceName(source)}
        </button>
      ) : (
        <span className="text-muted-foreground">
          {t("options.sites.lookup.general")}
        </span>
      )}
    </div>
  )
}

/** Shows what applies on a web address the user types: each item's value and where it is set. */
export function SiteLookup({
  settings,
  vaultNames,
  onOpenSite,
  onOpenRule,
  onAddSite,
}: {
  settings: Settings
  vaultNames: VaultNames
  onOpenSite: (entry: SiteEntry) => void
  onOpenRule: (rule: SiteRule) => void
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
  const invalid = typed !== "" && host === null
  const invalidId = `${id}-invalid`

  return (
    <div className="flex flex-col gap-3">
      <div>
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
      {host && (
        <LookupResult
          host={host}
          settings={settings}
          vaultNames={vaultNames}
          onOpenSource={({ site, rule }) =>
            rule ? onOpenRule(rule) : onOpenSite(site)
          }
          onAddSite={onAddSite}
        />
      )}
    </div>
  )
}

function LookupResult({
  host,
  settings,
  vaultNames,
  onOpenSource,
  onAddSite,
}: {
  host: string
  settings: Settings
  vaultNames: VaultNames
  onOpenSource: (source: BehaviorSource) => void
  onAddSite: (host: string) => void
}) {
  const { sources } = behaviorForHost(settings.sites, settings.rules, host)
  const site = siteSettingsFor(settings, host)
  // Only the domains the settings join; Apple's list of shared sites is not set here.
  const ownList = new Set(equivalentDomainsOf(host, []))
  const equivalent = equivalentDomainsOf(
    host,
    settings.equivalentDomains,
  ).filter((domain) => !ownList.has(domain))
  const covered =
    sitesForHost(settings.sites, host).length > 0 || equivalent.length > 0
  const listed = settings.sites.some((entry) => entry.site === host)
  const [showGeneral, setShowGeneral] = useState(false)
  const general = SITE_BEHAVIOR_KEYS.filter((key) => !sources[key])
  const shownKeys = SITE_BEHAVIOR_KEYS.filter(
    (key) => showGeneral || sources[key],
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
        {!listed && (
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
      {covered && (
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
          {shownKeys.map((key) => (
            <LookupRow
              key={key}
              name={itemName(key)}
              value={effectiveValueName(key, site, vaultNames)}
              source={sources[key] ?? null}
              onOpenSource={onOpenSource}
            />
          ))}
          {general.length > 0 && (
            <button
              type="button"
              aria-expanded={showGeneral}
              onClick={() => setShowGeneral((shown) => !shown)}
              className="flex w-full items-center gap-1.5 border-t px-4 py-2 text-left text-sm text-muted-foreground transition-colors outline-none first:border-t-0 hover:text-foreground focus-visible:bg-muted/50 focus-visible:text-foreground"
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
          )}
        </div>
      )}
    </div>
  )
}
