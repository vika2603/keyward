import { ChevronDownIcon, RotateCcwIcon } from "lucide-react"
import { useState } from "react"
import { matchNames } from "@/components/keyward/match-names"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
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
  type VaultNames,
} from "./site-rule-names"
import { useSitePreview } from "./use-site-preview"
import { VaultMenuItems } from "./vault-menu"

/** The items set by picking one value; the others take several vaults or a set of options. */
type ChoiceKey = Exclude<
  SiteBehaviorKey,
  "saveTargets" | "vaults" | "generator"
>

/** A menu choice for a setting with a single value. */
type ItemChoice = {
  [K in ChoiceKey]: {
    key: K
    value: NonNullable<SiteBehavior[K]>
    label: string
  }
}[ChoiceKey]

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

function onOrOff<K extends ChoiceKey>(
  key: K,
  whenOn: MessageKey,
  whenOff: MessageKey,
): { key: K; value: boolean; label: string }[] {
  return [
    { key, value: true, label: t(whenOn) },
    { key, value: false, label: t(whenOff) },
  ]
}

function choicesOf(key: ChoiceKey): ItemChoice[] {
  switch (key) {
    case "enabled":
      return onOrOff(
        key,
        "options.sites.chip.enabled",
        "options.sites.chip.disabled",
      )
    case "menuTrigger":
      return [
        { key, value: "focus", label: t("options.sites.chip.menuFocus") },
        { key, value: "click", label: t("options.sites.chip.menuClick") },
        { key, value: "off", label: t("options.sites.chip.menuOff") },
      ]
    case "autoSubmit":
      return onOrOff(
        key,
        "options.sites.chip.autoSubmit",
        "options.sites.chip.noAutoSubmit",
      )
    case "crossSiteFrames":
      return onOrOff(
        key,
        "options.sites.chip.crossSiteFrames",
        "options.sites.chip.noCrossSiteFrames",
      )
    case "httpAuth":
      return onOrOff(
        key,
        "options.sites.chip.httpAuth",
        "options.sites.chip.noHttpAuth",
      )
    case "takeOverPasskeys":
      return onOrOff(
        key,
        "options.sites.chip.passkeysMenu",
        "options.sites.chip.passkeysBrowser",
      )
    case "askSave":
      return onOrOff(
        key,
        "options.sites.chip.askSave",
        "options.sites.chip.noSave",
      )
    case "askUpdate":
      return onOrOff(
        key,
        "options.sites.chip.askUpdate",
        "options.sites.chip.noUpdate",
      )
    case "match":
      return matchNames().map(([value, name]) => ({
        key,
        value,
        label: t("options.sites.chip.match", { match: name }),
      }))
  }
}

function withChoice(behavior: SiteBehavior, choice: ItemChoice): SiteBehavior {
  return { ...behavior, [choice.key]: choice.value }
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

function ValueMenu({
  setting,
  label,
  editor,
}: {
  setting: Exclude<SiteBehaviorKey, "generator">
  label: string
  editor: EditorProps
}) {
  const { behavior, onChange, vaults, vaultNames, inherited } = editor
  function items() {
    if (isChoiceKey(setting)) {
      const choices = choicesOf(setting)
      const selected = choices.findIndex(
        (choice) => choice.value === behavior[setting],
      )
      return (
        <DropdownMenuRadioGroup
          value={String(selected)}
          onValueChange={(value) => {
            const choice = choices[Number(value)]
            if (choice) onChange(withChoice(behavior, choice))
          }}
        >
          {choices.map((choice, index) => (
            <DropdownMenuRadioItem
              key={choice.label}
              value={String(index)}
              closeOnClick
            >
              {choice.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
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
    <DropdownMenu>
      <DropdownMenuTrigger
        className={triggerStyle}
        aria-label={`${itemName(setting)}: ${label}`}
        title={label}
      >
        <span className="truncate">{label}</span>
        <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-44">
        {items()}
        {behavior[setting] !== undefined && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => onChange(without(behavior, setting))}
            >
              <RotateCcwIcon />
              {t(inherited ? "options.sites.reset" : "options.sites.unset")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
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
      <Collapsible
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
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    title={reset}
                    aria-label={`${reset} · ${itemName(key)}`}
                    onClick={() => {
                      setExpanded(false)
                      onChange(without(behavior, key))
                    }}
                  >
                    <RotateCcwIcon />
                  </Button>
                )}
                <CollapsibleTrigger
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
                </CollapsibleTrigger>
              </>
            ) : (
              <ValueMenu setting={key} label={label} editor={editor} />
            )}
          </div>
        </div>
        {key === "generator" && effective.generator && (
          <CollapsibleContent>
            <PasswordFields
              scope="site"
              options={effective.generator}
              limits={limits}
              onChange={(generator) => onChange({ ...behavior, generator })}
            />
          </CollapsibleContent>
        )}
      </Collapsible>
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
