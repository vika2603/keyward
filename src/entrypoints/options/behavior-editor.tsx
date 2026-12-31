import { ChevronDownIcon, RotateCcwIcon } from "lucide-react"
import { useState } from "react"
import { matchNames } from "@/components/keyward/match-names"
import { ToolButton } from "@/components/ui/button"
import * as Collapsible from "@/components/ui/collapsible"
import * as Menu from "@/components/ui/dropdown-menu"
import { needsSymbols } from "@/lib/generator"
import { type MessageKey, t } from "@/lib/i18n"
import type { VaultInfo } from "@/lib/providers/types"
import type { Settings } from "@/lib/settings"
import type {
  HostBehavior,
  SiteBehavior,
  SiteBehaviorKey,
} from "@/lib/site-rules"
import { cn } from "@/lib/utils"
import { PasswordFields } from "./password-fields"
import {
  effectiveValueName,
  itemName,
  menuTriggerChip,
  ON_OFF_CHIPS,
  type VaultNames,
} from "./site-rule-names"
import { useSitePreview } from "./use-site-preview"
import { VaultMenuItems } from "./vault-menu"

/** The items set by picking one value; the others take several vaults or a set of options. */
type ChoiceKey = Exclude<
  SiteBehaviorKey,
  "saveTargets" | "vaults" | "generator"
>

/** Settings grouped by task, below the password preview. */
const ITEM_GROUPS: readonly {
  label: MessageKey
  keys: readonly SiteBehaviorKey[]
}[] = [
  {
    label: "options.sites.group.fill",
    keys: [
      "enabled",
      "menuTrigger",
      "autoSubmit",
      "crossSiteFrames",
      "httpAuth",
      "takeOverPasskeys",
    ],
  },
  {
    label: "options.sites.group.save",
    keys: ["askSave", "askUpdate", "saveTargets"],
  },
  { label: "options.sites.group.logins", keys: ["vaults", "match"] },
]

function isChoiceKey(key: SiteBehaviorKey): key is ChoiceKey {
  return key !== "saveTargets" && key !== "vaults" && key !== "generator"
}

function choicesOf(key: ChoiceKey) {
  switch (key) {
    case "menuTrigger":
      return (["focus", "click", "off"] as const).map((value) => ({
        value,
        label: menuTriggerChip(value),
      }))
    case "match":
      return matchNames().map(([value, match]) => ({
        value,
        label: t("options.sites.chip.match", { match }),
      }))
    default:
      return ON_OFF_CHIPS[key].map((label, index) => ({
        value: index === 0,
        label: t(label),
      }))
  }
}

function without(behavior: SiteBehavior, key: SiteBehaviorKey): SiteBehavior {
  const next = { ...behavior }
  delete next[key]
  return next
}

/** Whether a behavior lets the offer to save new logins show, so that where they go matters. */
function savesNewLogins(behavior: SiteBehavior): boolean {
  return behavior.enabled !== false && behavior.askSave !== false
}

/** `behavior` as it is saved: vaults to save to only when saving is on, and only those still there. */
export function keptBehavior(
  behavior: SiteBehavior,
  vaults: readonly VaultInfo[],
): SiteBehavior {
  const kept = { ...behavior }
  if (!kept.saveTargets) return kept
  const available = kept.saveTargets.filter((id) =>
    vaults.some((vault) => vault.id === id),
  )
  if (available.length && savesNewLogins(kept)) kept.saveTargets = available
  else delete kept.saveTargets
  return kept
}

type EditorProps = {
  settings: Settings
  behavior: SiteBehavior
  onChange: (behavior: SiteBehavior) => void
  vaults: readonly VaultInfo[]
  vaultNames: VaultNames
  inherited?: HostBehavior
  host?: string
}

const triggerStyle =
  "inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md py-1.5 pr-1 pl-2 text-right text-sm hover:bg-muted aria-expanded:bg-accent aria-expanded:text-accent-foreground"

function ValueMenu(props: {
  setting: Exclude<SiteBehaviorKey, "generator">
  label: string
  editor: EditorProps
}) {
  const { setting } = props
  const { behavior, onChange, vaults, vaultNames, inherited } = props.editor
  function items() {
    if (isChoiceKey(setting)) {
      const choices = choicesOf(setting)
      const selected = choices.findIndex(
        (choice) => choice.value === behavior[setting],
      )
      return (
        <Menu.RadioGroup
          value={String(selected)}
          onValueChange={(value) => {
            const choice = choices[Number(value)]
            if (choice) onChange({ ...behavior, [setting]: choice.value })
          }}
        >
          {choices.map((choice, index) => (
            <Menu.RadioItem
              key={choice.label}
              value={String(index)}
              closeOnClick
            >
              {choice.label}
            </Menu.RadioItem>
          ))}
        </Menu.RadioGroup>
      )
    }
    return (
      <VaultMenuItems
        setting={setting}
        vaults={vaults}
        vaultNames={vaultNames}
        ids={behavior[setting] ?? []}
        onChange={(change) => {
          const ids = change(behavior[setting] ?? [])
          onChange(
            ids.length
              ? { ...behavior, [setting]: ids }
              : without(behavior, setting),
          )
        }}
      />
    )
  }
  return (
    <Menu.Root>
      <Menu.Trigger
        className={triggerStyle}
        aria-label={`${itemName(setting)}: ${props.label}`}
        title={props.label}
      >
        <span className="truncate">{props.label}</span>
        <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
      </Menu.Trigger>
      <Menu.Content align="end" className="w-auto min-w-44">
        {items()}
        {behavior[setting] !== undefined && (
          <>
            <Menu.Separator />
            {Menu.action(
              RotateCcwIcon,
              t(inherited ? "options.sites.reset" : "options.sites.unset"),
              () => onChange(without(behavior, setting)),
            )}
          </>
        )}
      </Menu.Content>
    </Menu.Root>
  )
}

/** Each setting has its own source. Viewing an inherited value never saves a copy. */
export function BehaviorEditor(editor: EditorProps) {
  const { behavior, settings, onChange, vaultNames, vaults, inherited, host } =
    editor
  const [expanded, setExpanded] = useState(false)
  const { effective, limits } = useSitePreview(
    settings,
    { ...inherited?.behavior, ...behavior },
    vaultNames,
    host,
  )
  function row(key: SiteBehaviorKey) {
    const own = behavior[key] !== undefined
    if (
      key === "saveTargets" &&
      (!savesNewLogins(behavior) || (!vaults.length && !own))
    )
      return null
    if (key === "vaults" && !vaults.length && !own) return null
    const source = inherited?.sources[key]
    const builtIn = key === "generator" && !!limits
    let origin = source?.rule?.name ?? source?.site.site
    if (builtIn) origin = t("popup.generator.builtIn")
    const unset = !inherited && !own
    const label = unset
      ? t("options.sites.unset")
      : effectiveValueName(key, effective, vaultNames)
    const reset = t(inherited ? "options.sites.reset" : "options.sites.unset")
    const editable = key === "generator" && expanded && effective.generator
    return (
      <Collapsible.Root
        key={key}
        open={Boolean(editable)}
        onOpenChange={setExpanded}
        className="min-w-0 border-b border-border/60 last:border-b-0"
      >
        <div className="flex min-h-10 items-center justify-between gap-3 py-1 text-sm">
          <div className="min-w-0 flex-1">
            {itemName(key)}
            {origin && (
              <span className="block break-words text-xs text-muted-foreground">
                {own ? t("options.sites.overrides", { name: origin }) : origin}
              </span>
            )}
          </div>
          <div
            className={cn(
              "flex max-w-[59%] min-w-0 items-center gap-0.5",
              own ? "font-medium text-foreground" : "text-muted-foreground",
            )}
          >
            {key === "generator" ? (
              <>
                {own && (
                  <ToolButton
                    size="icon-xs"
                    title={reset}
                    aria-label={`${reset} · ${itemName(key)}`}
                    onClick={() => {
                      setExpanded(false)
                      onChange(without(behavior, key))
                    }}
                  >
                    <RotateCcwIcon />
                  </ToolButton>
                )}
                <Collapsible.Trigger
                  className={triggerStyle}
                  aria-label={`${itemName(key)}: ${label}`}
                  disabled={needsSymbols(behavior.generator)}
                  title={label}
                >
                  <span className="min-w-0 break-words">{label}</span>
                  <ChevronDownIcon
                    className={cn(
                      "size-3.5 shrink-0 text-muted-foreground transition-transform",
                      expanded && "rotate-180",
                    )}
                  />
                </Collapsible.Trigger>
              </>
            ) : (
              <ValueMenu setting={key} label={label} editor={editor} />
            )}
          </div>
        </div>
        {key === "generator" && effective.generator && (
          <Collapsible.Content>
            <PasswordFields
              scope="site"
              options={effective.generator}
              limits={limits}
              onChange={(generator) => onChange({ ...behavior, generator })}
            />
          </Collapsible.Content>
        )}
      </Collapsible.Root>
    )
  }
  return (
    <div className="flex min-w-0 flex-col gap-5">
      {row("generator")}
      {ITEM_GROUPS.map((group) => (
        <section key={group.label} className="min-w-0">
          <h3 className="mb-1 text-sm font-semibold">{t(group.label)}</h3>
          {group.keys.map(row)}
        </section>
      ))}
    </div>
  )
}
