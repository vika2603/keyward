import { ChevronDownIcon, RefreshCwIcon, RotateCcwIcon } from "lucide-react"
import { useMemo, useState } from "react"
import { BrandIcon } from "@/components/keyward/brand-icon"
import { matchNames } from "@/components/keyward/match-names"
import { PasswordOptionsForm } from "@/components/keyward/password-options"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  defaultGeneratorOptions,
  type GeneratorOptions,
  generatePassword,
  keptPasswordOptions,
  needsSymbols,
  type PasswordLimits,
  passwordLength,
  samePasswordOptions,
} from "@/lib/generator"
import { type MessageKey, t } from "@/lib/i18n"
import type { VaultInfo } from "@/lib/providers/types"
import { type Settings, siteSettingsOf } from "@/lib/settings"
import type {
  HostBehavior,
  SiteBehavior,
  SiteBehaviorKey,
} from "@/lib/site-rules"
import { cn } from "@/lib/utils"
import {
  effectiveValueName,
  generatorSummary,
  itemName,
  type VaultNames,
  vaultListName,
} from "./site-rule-names"
import { useDefaultPassword, useSitePassword } from "./use-site-password"
import { isVaultChecked, toggledVaults, vaultChoices } from "./vault-choices"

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
  defaults?: boolean
}

function PasswordFields({
  defaults,
  options,
  limits,
  onChange,
}: {
  defaults?: boolean
  limits: PasswordLimits | null
  options: GeneratorOptions
  onChange: (options: GeneratorOptions) => void
}) {
  const [revision, setRevision] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: regenerate on request even without edits.
  const sample = useMemo(
    () => (needsSymbols(options) ? null : generatePassword(options, limits)),
    [options, limits, revision],
  )
  return (
    <div className="pb-2">
      <div className="flex items-center gap-3 border-b py-2">
        <span className="min-w-0 flex-1 break-all font-mono text-sm">
          {sample}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("options.sites.generator.another")}
          disabled={!sample}
          onClick={() => setRevision((value) => value + 1)}
        >
          <RefreshCwIcon />
        </Button>
      </div>
      <PasswordOptionsForm
        options={options}
        onChange={(patch) => {
          const changed = { ...options, ...patch }
          const next = defaults ? changed : keptPasswordOptions(changed)
          onChange({ ...next, length: passwordLength(next) })
        }}
      />
    </div>
  )
}

const triggerStyle =
  "inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-right text-sm hover:bg-muted aria-expanded:bg-accent aria-expanded:text-accent-foreground"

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
    if (editor.defaults && setting === "saveTargets") {
      return (
        <DropdownMenuRadioGroup
          value={behavior.saveTargets?.[0] ?? ""}
          onValueChange={(id) =>
            onChange(
              id
                ? { ...behavior, saveTargets: [id] }
                : without(behavior, "saveTargets"),
            )
          }
        >
          <DropdownMenuRadioItem value="" closeOnClick>
            {t("options.sites.value.generalDefault")}
          </DropdownMenuRadioItem>
          {vaults.map((vault) => (
            <DropdownMenuRadioItem key={vault.id} value={vault.id} closeOnClick>
              <BrandIcon kind={vault.kind} className="size-4" />
              <span className="min-w-0 max-w-64 [overflow-wrap:anywhere]">
                {vault.label}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      )
    }
    const ids = behavior[setting] ?? []
    const accounts = vaults
      .filter((vault) => vault.kind === "bitwarden")
      .map((vault) => vault.id)
    const choices = setting === "vaults" ? vaultChoices(vaults) : vaults
    const gone = ids.filter((id) => !choices.some((choice) => choice.id === id))
    const toggle = (id: string, checked: boolean) => {
      let next = ids.filter((saved) => saved !== id)
      if (setting === "vaults") next = toggledVaults(ids, accounts, id, checked)
      else if (checked) next.push(id)
      onChange(
        next.length
          ? { ...behavior, [setting]: next }
          : without(behavior, setting),
      )
    }
    return (
      <>
        {choices.map((choice) => (
          <DropdownMenuCheckboxItem
            key={choice.id}
            checked={
              setting === "vaults"
                ? isVaultChecked(ids, accounts, choice.id)
                : ids.includes(choice.id)
            }
            onCheckedChange={(checked) => toggle(choice.id, checked)}
          >
            <BrandIcon kind={choice.kind} className="size-4" />
            <span className="min-w-0 max-w-64 [overflow-wrap:anywhere]">
              {choice.label}
            </span>
          </DropdownMenuCheckboxItem>
        ))}
        {gone.map((id) => (
          <DropdownMenuCheckboxItem
            key={id}
            checked
            onCheckedChange={() => toggle(id, false)}
          >
            {vaultListName([id], vaultNames)}
          </DropdownMenuCheckboxItem>
        ))}
      </>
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
        {behavior[setting] !== undefined &&
          (!editor.defaults || setting === "vaults") && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => onChange(without(behavior, setting))}
              >
                <RotateCcwIcon />
                {editor.defaults
                  ? t("options.sites.value.allVaults")
                  : t(
                      inherited ? "options.sites.reset" : "options.sites.unset",
                    )}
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
  const effective = siteSettingsOf(settings, {
    ...inherited?.behavior,
    ...behavior,
  })
  if (editor.defaults) effective.vaults = behavior.vaults ?? null
  if (
    !editor.defaults &&
    !effective.saveTargets.length &&
    settings.defaultSaveTarget &&
    vaultNames.has(settings.defaultSaveTarget)
  )
    effective.saveTargets = [settings.defaultSaveTarget]
  const defaults = useDefaultPassword(!editor.defaults)
  const { password, limits } = useSitePassword(
    host,
    defaults,
    effective.generator,
  )
  function row(key: SiteBehaviorKey) {
    const own = behavior[key] !== undefined
    if (
      key === "saveTargets" &&
      ((!editor.defaults && !savesNewLogins(behavior)) ||
        (!vaults.length && !own))
    )
      return null
    if (key === "vaults" && !vaults.length && !own) return null
    const source = inherited?.sources[key]
    const builtIn = key === "generator" && !!limits
    let origin = source?.rule?.name ?? source?.site.site
    if (builtIn) origin = t("popup.generator.builtIn")
    const unset = !editor.defaults && !inherited && !own
    let label = effectiveValueName(key, effective, vaultNames)
    if (key === "generator" && password) label = generatorSummary(password)
    if (unset) label = t("options.sites.unset")
    const reset = editor.defaults
      ? t("options.sites.defaults.resetPassword")
      : t(inherited ? "options.sites.reset" : "options.sites.unset")
    const editable = key === "generator" && expanded && password
    return (
      <div
        className="min-w-0 border-b border-border/60 last:border-b-0"
        key={key}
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
              own || editor.defaults
                ? "font-medium text-foreground"
                : "text-muted-foreground",
            )}
          >
            {key === "generator" ? (
              <>
                {own &&
                  (!editor.defaults ||
                    (behavior.generator &&
                      !samePasswordOptions(
                        behavior.generator,
                        defaultGeneratorOptions,
                      ))) && (
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      title={reset}
                      aria-label={
                        editor.defaults ? reset : `${reset} · ${itemName(key)}`
                      }
                      onClick={() => {
                        if (editor.defaults) {
                          onChange({
                            ...behavior,
                            generator: defaultGeneratorOptions,
                          })
                          return
                        }
                        setExpanded(false)
                        onChange(without(behavior, key))
                      }}
                    >
                      <RotateCcwIcon />
                    </Button>
                  )}
                <button
                  type="button"
                  className={triggerStyle}
                  aria-label={`${itemName(key)}: ${label}`}
                  aria-expanded={expanded}
                  disabled={needsSymbols(behavior.generator)}
                  title={label}
                  onClick={() => setExpanded(!expanded)}
                >
                  <span className="min-w-0 break-words">{label}</span>
                  <ChevronDownIcon
                    className={cn(
                      "size-3.5 shrink-0 text-muted-foreground",
                      expanded && "rotate-180",
                    )}
                  />
                </button>
              </>
            ) : (
              <ValueMenu setting={key} label={label} editor={editor} />
            )}
          </div>
        </div>
        {editable && (
          <PasswordFields
            defaults={editor.defaults}
            options={editable}
            limits={limits}
            onChange={(generator) => onChange({ ...behavior, generator })}
          />
        )}
      </div>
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
