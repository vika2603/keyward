import * as Icons from "lucide-react"
import { type ReactNode, useMemo, useRef } from "react"
import { ToolButton } from "@/components/ui/button"
import * as Menu from "@/components/ui/dropdown-menu"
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
import { DomainChipContent } from "./pattern-input"
import { SavedFields } from "./saved-fields"
import { behaviorChips, type VaultNames } from "./site-rule-names"

function ListRow(props: {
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
  const { onDelete, onCopy } = props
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
      document.getElementById(props.actions ? "add-rule" : "add-site")
    onDelete()
    // Wait until the menu gives up focus before selecting the next row.
    queueMicrotask(() => target?.focus())
  }
  return (
    <li ref={row} aria-label={props.name}>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label={props.editLabel}
          aria-description={[props.description, props.detail].join(" ")}
          onClick={props.onEdit}
          className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3.5 text-left text-sm [overflow-wrap:anywhere] hover:text-brand-ink focus-visible:-outline-offset-2"
        >
          <span className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
            <span className="flex min-w-0 items-center gap-2 font-semibold">
              {props.title}
            </span>
            <span className="text-[13px] leading-5 text-foreground/80">
              {props.description}
            </span>
          </span>
          {props.detail && (
            <span className="max-w-full text-xs leading-4.5 text-muted-foreground @max-[600px]/settings:basis-full @min-[600px]/settings:max-w-[32%] @min-[600px]/settings:text-right">
              {props.detail}
            </span>
          )}
        </button>
        <Menu.Root
          modal={false}
          onOpenChange={(open) => {
            if (open) handoff.current = false
          }}
        >
          <Menu.Trigger
            render={
              <ToolButton
                actionLabel={t("options.sites.actions", { name: props.name })}
              />
            }
          >
            <Icons.Ellipsis />
          </Menu.Trigger>
          <Menu.Content
            finalFocus={() => !handoff.current}
            align="end"
            className="w-auto min-w-40"
          >
            {Menu.action(Icons.Pencil, t("options.sites.edit"), () =>
              openEditor(props.onEdit),
            )}
            {onCopy &&
              Menu.action(Icons.Copy, t("options.sites.copy"), () =>
                openEditor(onCopy),
              )}
            {props.actions}
            <Menu.Separator />
            <Menu.Item
              variant="destructive"
              aria-label={props.deleteLabel}
              onClick={remove}
            >
              <Icons.Trash2 />
              {t("options.sites.remove")}
            </Menu.Item>
          </Menu.Content>
        </Menu.Root>
      </div>
      <SavedFields fields={props.fields} />
    </li>
  )
}

interface Rows<T> {
  settings: Settings
  vaultNames: VaultNames
  onEdit: (item: T) => void
  onDelete: (item: T) => void
}

export function SiteRows(
  props: Rows<SiteEntry> & {
    entries: SiteEntry[]
    fields: Map<string, SavedField[]>
    onAdd: (host: string) => void
  },
) {
  const { settings, onAdd, onEdit, onDelete } = props
  const resolved = useMemo(
    () => listBehaviors(settings.sites, settings.rules),
    [settings.sites, settings.rules],
  )
  const listed = new Set(props.entries.map((entry) => entry.site))
  const extra = [...props.fields.keys()].filter((host) => !listed.has(host))
  if (!props.entries.length && !extra.length)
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
    <ul className="divide-y">
      {props.entries.map((entry) => {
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
            fields={props.fields.get(entry.site)}
            title={<DomainChipContent entry={entry.site} />}
            description={
              behaviorChips(behavior, props.vaultNames).join("\u00a0· ") ||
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
        <li key={host} aria-label={host}>
          <div className="flex items-center justify-between gap-2 py-3 text-sm font-medium">
            <span className="flex min-w-0 items-center gap-2 [overflow-wrap:anywhere]">
              <DomainChipContent entry={host} />
            </span>
            <ToolButton
              aria-label={t("options.sites.lookup.addSite", { host })}
              title={t("options.sites.sites.add")}
              onClick={() => onAdd(host)}
            >
              <Icons.Plus />
            </ToolButton>
          </div>
          <SavedFields fields={props.fields.get(host)} />
        </li>
      ))}
    </ul>
  )
}

export function RuleRows(
  props: Rows<SiteRule> & {
    onCopy: (rule: SiteRule) => void
    onChange: (id: string, action: "toggle" | "up" | "down") => void
  },
) {
  const { sites, rules } = props.settings
  if (!rules.length)
    return (
      <p className="py-5 text-center text-muted-foreground">
        {t("options.sites.rules.empty")}
      </p>
    )
  return (
    <ul className="divide-y">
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
                <Icons.Layers className="size-4 shrink-0 text-muted-foreground" />
                {rule.name}
              </>
            }
            description={
              behaviorChips(rule.behavior, props.vaultNames).join("\u00a0· ") ||
              t("options.sites.nothingSet")
            }
            detail={detail}
            editLabel={t("options.sites.rules.edit", { rule: rule.name })}
            deleteLabel={t("options.sites.rules.delete", { rule: rule.name })}
            onEdit={() => props.onEdit(rule)}
            onDelete={() => props.onDelete(rule)}
            onCopy={() => props.onCopy(rule)}
            actions={
              <>
                <Menu.Item onClick={() => props.onChange(rule.id, "toggle")}>
                  {rule.paused ? <Icons.Play /> : <Icons.Pause />}
                  {t(
                    rule.paused
                      ? "options.sites.resume"
                      : "options.sites.pause",
                  )}
                </Menu.Item>
                {rules.length > 1 && (
                  <>
                    <Menu.Separator />
                    {Menu.action(
                      Icons.ArrowUp,
                      t("options.sites.up"),
                      () => props.onChange(rule.id, "up"),
                      { disabled: index === 0 },
                    )}
                    {Menu.action(
                      Icons.ArrowDown,
                      t("options.sites.down"),
                      () => props.onChange(rule.id, "down"),
                      { disabled: index === rules.length - 1 },
                    )}
                  </>
                )}
              </>
            }
          />
        )
      })}
    </ul>
  )
}
