import { ChevronDownIcon, PlusIcon, RefreshCwIcon } from "lucide-react"
import { Fragment, useMemo, useState } from "react"
import { BrandIcon, providerName } from "@/components/keyward/brand-icon"
import { matchNames } from "@/components/keyward/match-names"
import { PasswordOptionsForm } from "@/components/keyward/password-options"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  type GeneratorOptions,
  generatePassword,
  getGeneratorOptions,
  keptPasswordOptions,
} from "@/lib/generator"
import { type MessageKey, t } from "@/lib/i18n"
import type { ProviderKind, VaultInfo } from "@/lib/providers/types"
import type { SiteSettings } from "@/lib/settings"
import {
  SITE_BEHAVIOR_KEYS,
  type SiteBehavior,
  type SiteBehaviorKey,
} from "@/lib/site-rules"
import {
  effectiveValueName,
  itemName,
  type VaultNames,
  valueChip,
  vaultListName,
} from "./site-rule-names"

/** The items set by picking one value; the others take several vaults or a set of options. */
type ChoiceKey = Exclude<
  SiteBehaviorKey,
  "saveTargets" | "vaults" | "generator"
>

/** A value of an item, named as the tag that shows it once set. */
type ItemChoice = {
  [K in ChoiceKey]: {
    key: K
    value: NonNullable<SiteBehavior[K]>
    label: string
  }
}[ChoiceKey]

/** The items as the menu that adds one groups them, in the order of `SITE_BEHAVIOR_KEYS`. */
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
    keys: ["askSave", "askUpdate", "saveTargets", "generator"],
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

/** A vault a site can be limited to. */
interface VaultChoice {
  /** A vault's ID, or a provider's kind standing for all of its vaults. */
  id: string
  label: string
  kind: ProviderKind
}

/**
 * The vaults a site can be limited to: Passwords and Bitwarden as a whole, which takes in
 * accounts added later, and with several Bitwarden accounts each one of them.
 */
function vaultChoices(vaults: readonly VaultInfo[]): VaultChoice[] {
  const accounts = vaults.filter((vault) => vault.kind === "bitwarden")
  const choices: VaultChoice[] = vaults
    .filter((vault) => vault.kind === "apple")
    .map((vault) => ({ id: vault.id, label: vault.label, kind: vault.kind }))
  if (accounts.length === 0) return choices
  choices.push({
    id: "bitwarden",
    label:
      accounts.length > 1
        ? t("options.sites.value.allBitwarden")
        : providerName("bitwarden"),
    kind: "bitwarden",
  })
  if (accounts.length > 1)
    choices.push(
      ...accounts.map((vault) => ({
        id: vault.id,
        label: vault.label,
        kind: vault.kind,
      })),
    )
  return choices
}

const TAG =
  "inline-flex h-7 max-w-full items-center gap-1 rounded-md border border-border/80 bg-secondary/60 px-2 text-xs font-medium transition-colors hover:bg-secondary aria-expanded:bg-secondary"

function TagLabel({ label }: { label: string }) {
  return (
    <>
      <span className="truncate">{label}</span>
      <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />
    </>
  )
}

function RemoveItem({ onRemove }: { onRemove: () => void }) {
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onClick={onRemove}>
        {t("options.sites.tags.remove")}
      </DropdownMenuItem>
    </>
  )
}

/** A set item: its value as a tag, which opens the item's other values and a way to remove it. */
function ItemTag({
  behavior,
  choiceKey,
  vaultNames,
  onChange,
}: {
  behavior: SiteBehavior
  choiceKey: ChoiceKey
  vaultNames: VaultNames
  onChange: (behavior: SiteBehavior) => void
}) {
  const choices = choicesOf(choiceKey)
  const selected = choices.findIndex(
    (choice) => choice.value === behavior[choiceKey],
  )
  const label =
    valueChip(behavior, choiceKey, vaultNames) ?? itemName(choiceKey)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={TAG}
        aria-label={`${itemName(choiceKey)}: ${label}`}
      >
        <TagLabel label={label} />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-auto min-w-44">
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
        <RemoveItem onRemove={() => onChange(without(behavior, choiceKey))} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The vaults to save to as a tag, which opens a check for each vault. */
function SaveTargetsTag({
  behavior,
  vaults,
  vaultNames,
  onChange,
}: {
  behavior: SiteBehavior
  vaults: readonly VaultInfo[]
  vaultNames: VaultNames
  onChange: (behavior: SiteBehavior) => void
}) {
  const targets = behavior.saveTargets ?? []
  const label = valueChip(behavior, "saveTargets", vaultNames) ?? ""
  const toggle = (vaultId: string, checked: boolean) => {
    const next = checked
      ? [...targets.filter((id) => id !== vaultId), vaultId]
      : targets.filter((id) => id !== vaultId)
    onChange(
      next.length
        ? { ...behavior, saveTargets: next }
        : without(behavior, "saveTargets"),
    )
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={TAG}
        aria-label={`${itemName("saveTargets")}: ${label}`}
      >
        <TagLabel label={label} />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-auto min-w-44">
        {vaults.map((vault) => (
          <DropdownMenuCheckboxItem
            key={vault.id}
            checked={targets.includes(vault.id)}
            onCheckedChange={(checked) => toggle(vault.id, checked)}
          >
            <BrandIcon kind={vault.kind} className="size-4" />
            <span className="max-w-56 truncate">{vault.label}</span>
          </DropdownMenuCheckboxItem>
        ))}
        <RemoveItem
          onRemove={() => onChange(without(behavior, "saveTargets"))}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The vaults a site gets logins from as a tag, which opens a check for each one. Bitwarden as a
 * whole checks each of its accounts; unchecking one of them leaves the others checked one by one.
 */
function VaultsTag({
  behavior,
  vaults,
  vaultNames,
  onChange,
}: {
  behavior: SiteBehavior
  vaults: readonly VaultInfo[]
  vaultNames: VaultNames
  onChange: (behavior: SiteBehavior) => void
}) {
  const ids = behavior.vaults ?? []
  const choices = vaultChoices(vaults)
  const accountIds = vaults
    .filter((vault) => vault.kind === "bitwarden")
    .map((vault) => vault.id)
  const gone = ids.filter((id) => !choices.some((choice) => choice.id === id))
  const label = valueChip(behavior, "vaults", vaultNames) ?? ""
  const isChecked = (choice: VaultChoice) =>
    ids.includes(choice.id) ||
    (accountIds.includes(choice.id) && ids.includes("bitwarden"))
  const save = (next: string[]) =>
    onChange(
      next.length ? { ...behavior, vaults: next } : without(behavior, "vaults"),
    )
  const toggle = (choiceId: string, checked: boolean) => {
    if (choiceId === "bitwarden") {
      const others = ids.filter(
        (id) => id !== "bitwarden" && !accountIds.includes(id),
      )
      save(checked ? [...others, "bitwarden"] : others)
      return
    }
    if (accountIds.includes(choiceId) && ids.includes("bitwarden")) {
      const rest = accountIds.filter((id) => id !== choiceId)
      save([...ids.filter((id) => id !== "bitwarden"), ...rest])
      return
    }
    save(
      checked
        ? [...ids.filter((id) => id !== choiceId), choiceId]
        : ids.filter((id) => id !== choiceId),
    )
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={TAG}
        aria-label={`${itemName("vaults")}: ${label}`}
      >
        <TagLabel label={label} />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-auto min-w-52">
        {choices.map((choice) => (
          <DropdownMenuCheckboxItem
            key={choice.id}
            checked={isChecked(choice)}
            onCheckedChange={(checked) => toggle(choice.id, checked)}
          >
            <BrandIcon kind={choice.kind} className="size-4" />
            <span className="max-w-56 truncate">{choice.label}</span>
          </DropdownMenuCheckboxItem>
        ))}
        {gone.map((id) => (
          <DropdownMenuCheckboxItem
            key={id}
            checked
            onCheckedChange={() => toggle(id, false)}
          >
            <span className="max-w-56 truncate">
              {vaultListName([id], vaultNames)}
            </span>
          </DropdownMenuCheckboxItem>
        ))}
        <RemoveItem onRemove={() => onChange(without(behavior, "vaults"))} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The options of passwords generated for the site as a tag, which opens them with a sample password. */
function GeneratorTag({
  behavior,
  options,
  vaultNames,
  defaultOpen,
  onChange,
}: {
  behavior: SiteBehavior
  options: GeneratorOptions
  vaultNames: VaultNames
  /** Opens the options at once, as when the item has just been added. */
  defaultOpen: boolean
  onChange: (behavior: SiteBehavior) => void
}) {
  const [samples, setSamples] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of `samples` asks for another sample.
  const sample = useMemo(() => generatePassword(options), [options, samples])
  const label = valueChip(behavior, "generator", vaultNames) ?? ""
  const change = (patch: Partial<GeneratorOptions>) => {
    const next = keptPasswordOptions({ ...options, ...patch })
    onChange({ ...behavior, generator: next })
  }
  return (
    <Popover defaultOpen={defaultOpen}>
      <PopoverTrigger
        className={TAG}
        aria-label={`${itemName("generator")}: ${label}`}
      >
        <TagLabel label={label} />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-88 gap-0 p-0">
        <div className="flex items-center gap-2 border-b py-1.5 pr-1.5 pl-3">
          <span className="min-w-0 flex-1 truncate font-mono text-sm">
            {sample}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("options.sites.generator.another")}
            title={t("options.sites.generator.another")}
            onClick={() => setSamples((count) => count + 1)}
          >
            <RefreshCwIcon />
          </Button>
        </div>
        <PasswordOptionsForm options={options} onChange={change} />
        <div className="border-t p-1.5">
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive hover:text-destructive"
            onClick={() => onChange(without(behavior, "generator"))}
          >
            {t("options.sites.tags.remove")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** An item in the menu that adds one, with what it is now, if known, lined up on the right. */
function AddMenuItemName({
  name,
  current,
}: {
  name: string
  current: string | undefined
}) {
  return (
    <span className="flex flex-1 items-center justify-between gap-6">
      <span>{name}</span>
      {current && (
        <span className="text-xs text-muted-foreground">{current}</span>
      )}
    </span>
  )
}

/** A value the menu that adds an item offers for it. */
interface AddChoice {
  id: string
  label: string
  kind: ProviderKind | null
  pick: () => void
}

/**
 * What a site or a rule sets, as tags of the values set, and a menu that adds an item not set
 * yet, grouped as the general settings group them. Items not set take no room.
 */
export function BehaviorTags({
  behavior,
  onChange,
  vaults,
  vaultNames,
  current,
}: {
  behavior: SiteBehavior
  onChange: (behavior: SiteBehavior) => void
  /** Vaults a login can come from or be saved to. */
  vaults: readonly VaultInfo[]
  vaultNames: VaultNames
  /** For a site: what applies there while the site does not set an item, shown beside it in the menu. */
  current?: SiteSettings
}) {
  const [added, setAdded] = useState<SiteBehaviorKey | null>(null)
  const savesTo = vaults.length > 0 && savesNewLogins(behavior)
  const canLimitVaults = vaultChoices(vaults).length > 1

  const isShown = (key: SiteBehaviorKey) =>
    behavior[key] !== undefined && (key !== "saveTargets" || savesTo)
  const canAdd = (key: SiteBehaviorKey) => {
    if (behavior[key] !== undefined) return false
    if (key === "saveTargets") return savesTo
    if (key === "vaults") return canLimitVaults
    return true
  }
  const add = (next: SiteBehavior, key: SiteBehaviorKey) => {
    setAdded(key)
    onChange(next)
  }
  // Starts from the options that apply now, which the user changes from there.
  const addGenerator = async () => {
    const start = current?.generator ?? (await getGeneratorOptions())
    add({ ...behavior, generator: keptPasswordOptions(start) }, "generator")
  }

  const groups = ITEM_GROUPS.map((group) => ({
    ...group,
    keys: group.keys.filter(canAdd),
  })).filter((group) => group.keys.length > 0)

  const tagOf = (key: SiteBehaviorKey) => {
    if (isChoiceKey(key))
      return (
        <ItemTag
          key={key}
          behavior={behavior}
          choiceKey={key}
          vaultNames={vaultNames}
          onChange={onChange}
        />
      )
    if (key === "saveTargets")
      return (
        <SaveTargetsTag
          key={key}
          behavior={behavior}
          vaults={vaults}
          vaultNames={vaultNames}
          onChange={onChange}
        />
      )
    if (key === "vaults")
      return (
        <VaultsTag
          key={key}
          behavior={behavior}
          vaults={vaults}
          vaultNames={vaultNames}
          onChange={onChange}
        />
      )
    if (!behavior.generator) return null
    return (
      <GeneratorTag
        key={key}
        behavior={behavior}
        options={behavior.generator}
        vaultNames={vaultNames}
        defaultOpen={added === "generator"}
        onChange={onChange}
      />
    )
  }

  const choicesToAdd = (key: SiteBehaviorKey): AddChoice[] => {
    if (isChoiceKey(key))
      return choicesOf(key).map((choice) => ({
        id: choice.label,
        label: choice.label,
        kind: null,
        pick: () => add(withChoice(behavior, choice), key),
      }))
    const listed: Omit<AddChoice, "pick">[] =
      key === "vaults"
        ? vaultChoices(vaults)
        : vaults.map(({ id, label, kind }) => ({ id, label, kind }))
    return listed.map((choice) => ({
      ...choice,
      pick: () => add({ ...behavior, [key]: [choice.id] }, key),
    }))
  }

  const addItemOf = (key: SiteBehaviorKey) => {
    const name = (
      <AddMenuItemName
        name={itemName(key)}
        current={current && effectiveValueName(key, current, vaultNames)}
      />
    )
    if (key === "generator")
      return (
        <DropdownMenuItem key={key} onClick={() => void addGenerator()}>
          {name}
        </DropdownMenuItem>
      )
    return (
      <DropdownMenuSub key={key}>
        <DropdownMenuSubTrigger>{name}</DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="w-auto min-w-44">
          {choicesToAdd(key).map((choice) => (
            <DropdownMenuItem key={choice.id} onClick={choice.pick}>
              {choice.kind && (
                <BrandIcon kind={choice.kind} className="size-4" />
              )}
              <span className="max-w-56 truncate">{choice.label}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    )
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {SITE_BEHAVIOR_KEYS.filter(isShown).map(tagOf)}
      {groups.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger className="inline-flex h-7 items-center gap-1 rounded-md border border-dashed border-border px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground">
            <PlusIcon className="size-3.5" />
            {t("options.sites.tags.add")}
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-auto min-w-60">
            {groups.map((group, index) => (
              <Fragment key={group.label}>
                {index > 0 && <DropdownMenuSeparator />}
                <DropdownMenuGroup>
                  <DropdownMenuLabel>{t(group.label)}</DropdownMenuLabel>
                  {group.keys.map(addItemOf)}
                </DropdownMenuGroup>
              </Fragment>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}
