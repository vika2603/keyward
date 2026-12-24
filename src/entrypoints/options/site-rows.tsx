import {
  ArrowDownIcon,
  ArrowUpIcon,
  CopyIcon,
  EllipsisIcon,
  LayersIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react"
import { type ReactNode, useMemo, useRef } from "react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { t } from "@/lib/i18n"
import type { SavedField } from "@/lib/saved-fields"
import type { Settings } from "@/lib/settings"
import {
  behaviorForEntry,
  listBehaviors,
  SITE_BEHAVIOR_KEYS,
  type SiteEntry,
  type SiteRule,
} from "@/lib/site-rules"
import { Card } from "./parts"
import { DomainChipContent } from "./pattern-input"
import { SavedFields } from "./saved-fields"
import { behaviorChips, type VaultNames } from "./site-rule-names"

function ListRow({
  name,
  fields,
  title,
  description,
  detail,
  editLabel,
  deleteLabel,
  onEdit,
  onDelete,
  onCopy,
  actions,
}: {
  name: string
  fields?: SavedField[]
  title: ReactNode
  description: string
  detail: string
  editLabel: string
  deleteLabel: string
  onEdit: () => void
  onDelete: () => void
  onCopy?: () => void
  actions?: ReactNode
}) {
  const row = useRef<HTMLLIElement>(null)
  const handoff = useRef(false)
  function openEditor(open: () => void) {
    // The editor owns focus even after the menu finishes its exit animation.
    handoff.current = true
    open()
  }
  function remove() {
    handoff.current = true
    const neighbor =
      row.current?.nextElementSibling ?? row.current?.previousElementSibling
    const target =
      neighbor?.querySelector("button") ??
      document.getElementById(actions ? "add-rule" : "add-site")
    onDelete()
    // Wait until the menu gives up focus before selecting the next row.
    queueMicrotask(() => target?.focus())
  }
  return (
    <li ref={row} aria-label={name} className="border-t first:border-t-0">
      <div className="flex items-center gap-2 pr-3.5 hover:bg-muted/50">
        <button
          type="button"
          aria-label={editLabel}
          aria-description={[description, detail].join(" ")}
          onClick={onEdit}
          className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 pl-5 text-left text-sm [overflow-wrap:anywhere] focus-visible:-outline-offset-2"
        >
          <span className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
            <span className="flex min-w-0 items-center gap-2 font-medium">
              {title}
            </span>
            <span className="text-muted-foreground">{description}</span>
          </span>
          {detail && (
            <span className="max-w-full text-muted-foreground max-sm:basis-full sm:max-w-[42%] sm:text-right">
              {detail}
            </span>
          )}
        </button>
        <DropdownMenu
          modal={false}
          onOpenChange={(open) => {
            if (open) handoff.current = false
          }}
        >
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                title={t("options.sites.actions", { name })}
                aria-label={t("options.sites.actions", { name })}
              />
            }
          >
            <EllipsisIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            finalFocus={() => !handoff.current}
            align="end"
            className="w-auto min-w-40"
          >
            <DropdownMenuItem onClick={() => openEditor(onEdit)}>
              <PencilIcon />
              {t("options.sites.edit")}
            </DropdownMenuItem>
            {onCopy && (
              <DropdownMenuItem onClick={() => openEditor(onCopy)}>
                <CopyIcon />
                {t("options.sites.copy")}
              </DropdownMenuItem>
            )}
            {actions}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              aria-label={deleteLabel}
              onClick={remove}
            >
              <Trash2Icon />
              {t("options.sites.remove")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <SavedFields fields={fields} />
    </li>
  )
}

interface Rows<T> {
  settings: Settings
  vaultNames: VaultNames
  onEdit: (item: T) => void
  onDelete: (item: T) => void
}

export function SiteRows({
  settings,
  entries,
  fields,
  onAdd,
  vaultNames,
  onEdit,
  onDelete,
}: Rows<SiteEntry> & {
  entries: SiteEntry[]
  fields: Map<string, SavedField[]>
  onAdd: (host: string) => void
}) {
  const resolved = useMemo(
    () => listBehaviors(settings.sites, settings.rules),
    [settings.sites, settings.rules],
  )
  const listed = new Set(entries.map((entry) => entry.site))
  const extra = [...fields.keys()].filter((host) => !listed.has(host))
  if (!entries.length && !extra.length)
    return (
      <p className="py-5 text-center text-muted-foreground">
        {t(
          settings.sites.length
            ? "options.sites.noResults"
            : "options.sites.sites.empty",
        )}
      </p>
    )
  return (
    <Card>
      <ul>
        {entries.map((entry) => {
          const { behavior, sources } =
            resolved.get(entry) ?? behaviorForEntry(entry, settings.rules)
          const names = new Set(
            Object.values(sources).map(
              (source) =>
                source.rule?.name ??
                (source.site === entry
                  ? t("options.sites.direct")
                  : source.site.site),
            ),
          )
          return (
            <ListRow
              key={entry.site}
              name={entry.site}
              fields={fields.get(entry.site)}
              title={<DomainChipContent entry={entry.site} />}
              description={
                behaviorChips(behavior, vaultNames).join("\u00a0· ") ||
                t("options.general.title")
              }
              detail={[...names].join(t("options.sites.value.separator"))}
              editLabel={t("options.sites.sites.edit", { site: entry.site })}
              deleteLabel={t("options.sites.sites.delete", {
                site: entry.site,
              })}
              onEdit={() => onEdit(entry)}
              onDelete={() => onDelete(entry)}
            />
          )
        })}
        {extra.map((host) => (
          <li
            key={host}
            aria-label={host}
            className="border-t first:border-t-0"
          >
            <div className="flex items-center justify-between gap-2 py-2 pr-3.5 pl-5 text-sm font-medium">
              <span className="flex min-w-0 items-center gap-2 [overflow-wrap:anywhere]">
                <DomainChipContent entry={host} />
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("options.sites.lookup.addSite", { host })}
                title={t("options.sites.sites.add")}
                onClick={() => onAdd(host)}
              >
                <PlusIcon />
              </Button>
            </div>
            <SavedFields fields={fields.get(host)} />
          </li>
        ))}
      </ul>
    </Card>
  )
}

export function RuleRows({
  settings,
  vaultNames,
  onEdit,
  onCopy,
  onChange,
  onDelete,
}: Rows<SiteRule> & {
  onCopy: (rule: SiteRule) => void
  onChange: (id: string, action: "toggle" | "up" | "down") => void
}) {
  const { sites, rules } = settings
  if (!rules.length)
    return (
      <p className="py-5 text-center text-muted-foreground">
        {t("options.sites.rules.empty")}
      </p>
    )
  return (
    <Card>
      <ul>
        {rules.map((rule, index) => {
          const using = sites.filter((entry) => entry.rules.includes(rule.id))
          const overridden = rule.paused
            ? 0
            : using.filter((entry) => {
                const { sources } = behaviorForEntry(entry, rules)
                return SITE_BEHAVIOR_KEYS.some(
                  (key) =>
                    rule.behavior[key] !== undefined &&
                    sources[key]?.rule?.id !== rule.id,
                )
              }).length
          let count = t("options.sites.siteCount", { count: using.length })
          if (!using.length) count = t("options.sites.ruleDialog.unused")
          if (using.length === 1 && using[0]) count = using[0].site
          const detail = [
            rule.paused ? t("options.sites.paused") : null,
            count,
            overridden
              ? t("options.sites.overridden", { count: overridden })
              : null,
          ]
            .filter(Boolean)
            .join("\u00a0· ")
          return (
            <ListRow
              key={rule.id}
              name={rule.name}
              title={
                <>
                  <LayersIcon className="size-4 shrink-0 text-muted-foreground" />
                  {rule.name}
                </>
              }
              description={
                behaviorChips(rule.behavior, vaultNames).join("\u00a0· ") ||
                t("options.sites.nothingSet")
              }
              detail={detail}
              editLabel={t("options.sites.rules.edit", { rule: rule.name })}
              deleteLabel={t("options.sites.rules.delete", { rule: rule.name })}
              onEdit={() => onEdit(rule)}
              onDelete={() => onDelete(rule)}
              onCopy={() => onCopy(rule)}
              actions={
                <>
                  <DropdownMenuItem onClick={() => onChange(rule.id, "toggle")}>
                    {rule.paused ? <PlayIcon /> : <PauseIcon />}
                    {t(
                      rule.paused
                        ? "options.sites.resume"
                        : "options.sites.pause",
                    )}
                  </DropdownMenuItem>
                  {rules.length > 1 && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        disabled={index === 0}
                        onClick={() => onChange(rule.id, "up")}
                      >
                        <ArrowUpIcon />
                        {t("options.sites.up")}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={index === rules.length - 1}
                        onClick={() => onChange(rule.id, "down")}
                      >
                        <ArrowDownIcon />
                        {t("options.sites.down")}
                      </DropdownMenuItem>
                    </>
                  )}
                </>
              }
            />
          )
        })}
      </ul>
    </Card>
  )
}
