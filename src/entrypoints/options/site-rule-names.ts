import { providerName } from "@/components/keyward/brand-icon"
import { matchNames } from "@/components/keyward/match-names"
import type { GeneratorOptions } from "@/lib/generator"
import { type MessageKey, t } from "@/lib/i18n"
import type { MenuTrigger, SiteSettings } from "@/lib/settings"
import {
  type BehaviorSource,
  SITE_BEHAVIOR_KEYS,
  type SiteBehavior,
  type SiteBehaviorKey,
} from "@/lib/site-rules"
import { nameOf } from "./parts"

/** Names of the vaults a rule can name, by vault ID. */
export type VaultNames = ReadonlyMap<string, string>

export function menuTriggerNames(): [MenuTrigger, string][] {
  return [
    ["focus", t("options.fill.menuTrigger.focus")],
    ["click", t("options.fill.menuTrigger.click")],
    ["off", t("options.fill.menuTrigger.off")],
  ]
}

export function itemName(key: SiteBehaviorKey): string {
  switch (key) {
    case "enabled":
      return t("options.sites.item.enabled")
    case "menuTrigger":
      return t("options.sites.item.menuTrigger")
    case "autoSubmit":
      return t("options.sites.item.autoSubmit")
    case "crossSiteFrames":
      return t("options.sites.item.crossSiteFrames")
    case "httpAuth":
      return t("options.sites.item.httpAuth")
    case "takeOverPasskeys":
      return t("options.sites.item.takeOverPasskeys")
    case "askSave":
      return t("options.sites.item.askSave")
    case "askUpdate":
      return t("options.sites.item.askUpdate")
    case "saveTargets":
      return t("options.sites.item.saveTargets")
    case "generator":
      return t("options.sites.item.generator")
    case "vaults":
      return t("options.sites.item.vaults")
    case "match":
      return t("options.sites.item.match")
  }
}

/** Where an item is set, as the lookup names it: the site, or the rule and the site that takes it on. */
export function sourceName({ site, rule }: BehaviorSource): string {
  if (!rule) return site.site
  return t("options.sites.lookup.fromRule", {
    rule: rule.name,
    site: site.site,
  })
}

function onOffName(on: boolean): string {
  return on ? t("options.sites.value.on") : t("options.sites.value.off")
}

function askName(ask: boolean): string {
  return ask ? t("options.sites.value.ask") : t("options.sites.value.dontAsk")
}

function passkeysName(takeOver: boolean): string {
  return takeOver
    ? t("options.sites.value.passkeysMenu")
    : t("options.sites.value.passkeysBrowser")
}

/**
 * A vault's name: as the vault list has it, a provider's for its kind, which stands for all of
 * its vaults, and a placeholder for a vault that is gone, such as an account signed out of.
 */
function vaultName(id: string, vaults: VaultNames): string {
  const known = vaults.get(id)
  if (known) return known
  if (id === "apple" || id === "bitwarden") return providerName(id)
  return t("options.sites.value.removedVault")
}

export function vaultListName(
  ids: readonly string[],
  vaults: VaultNames,
): string {
  return ids
    .map((id) => vaultName(id, vaults))
    .join(t("options.sites.value.separator"))
}

/** A short account of password options: the length, and the character types left out. */
export function generatorSummary(options: GeneratorOptions): string {
  const parts = [
    t("options.sites.generator.length", { length: options.length }),
  ]
  if (!options.upper) parts.push(t("options.sites.generator.noUpper"))
  if (!options.lower) parts.push(t("options.sites.generator.noLower"))
  if (!options.digits) parts.push(t("options.sites.generator.noDigits"))
  if (!options.symbols) parts.push(t("options.sites.generator.noSymbols"))
  return parts.join(" · ")
}

function pick(
  value: boolean,
  whenTrue: MessageKey,
  whenFalse: MessageKey,
): string {
  return value ? t(whenTrue) : t(whenFalse)
}

/** The label of an item's value as a tag or chip shows it, such as "Keyward off". */
export function valueChip(
  behavior: SiteBehavior,
  key: SiteBehaviorKey,
  vaults: VaultNames,
): string | null {
  switch (key) {
    case "enabled":
      return behavior.enabled === undefined
        ? null
        : pick(
            behavior.enabled,
            "options.sites.chip.enabled",
            "options.sites.chip.disabled",
          )
    case "menuTrigger":
      return behavior.menuTrigger === undefined
        ? null
        : menuTriggerChip(behavior.menuTrigger)
    case "autoSubmit":
      return behavior.autoSubmit === undefined
        ? null
        : pick(
            behavior.autoSubmit,
            "options.sites.chip.autoSubmit",
            "options.sites.chip.noAutoSubmit",
          )
    case "crossSiteFrames":
      return behavior.crossSiteFrames === undefined
        ? null
        : pick(
            behavior.crossSiteFrames,
            "options.sites.chip.crossSiteFrames",
            "options.sites.chip.noCrossSiteFrames",
          )
    case "httpAuth":
      return behavior.httpAuth === undefined
        ? null
        : pick(
            behavior.httpAuth,
            "options.sites.chip.httpAuth",
            "options.sites.chip.noHttpAuth",
          )
    case "takeOverPasskeys":
      return behavior.takeOverPasskeys === undefined
        ? null
        : pick(
            behavior.takeOverPasskeys,
            "options.sites.chip.passkeysMenu",
            "options.sites.chip.passkeysBrowser",
          )
    case "askSave":
      return behavior.askSave === undefined
        ? null
        : pick(
            behavior.askSave,
            "options.sites.chip.askSave",
            "options.sites.chip.noSave",
          )
    case "askUpdate":
      return behavior.askUpdate === undefined
        ? null
        : pick(
            behavior.askUpdate,
            "options.sites.chip.askUpdate",
            "options.sites.chip.noUpdate",
          )
    case "saveTargets":
      return behavior.saveTargets === undefined
        ? null
        : t("options.sites.chip.saveTargets", {
            vaults: vaultListName(behavior.saveTargets, vaults),
          })
    case "generator":
      return behavior.generator === undefined
        ? null
        : t("options.sites.chip.generator", {
            summary: generatorSummary(behavior.generator),
          })
    case "vaults":
      return behavior.vaults === undefined
        ? null
        : t("options.sites.chip.vaults", {
            vaults: vaultListName(behavior.vaults, vaults),
          })
    case "match":
      return behavior.match === undefined
        ? null
        : t("options.sites.chip.match", {
            match: nameOf(matchNames(), behavior.match),
          })
  }
}

/** Short labels for what a site or a rule sets, in the order of its items. */
export function behaviorChips(
  behavior: SiteBehavior,
  vaults: VaultNames,
): string[] {
  return SITE_BEHAVIOR_KEYS.flatMap(
    (key) => valueChip(behavior, key, vaults) ?? [],
  )
}

function menuTriggerChip(trigger: MenuTrigger): string {
  if (trigger === "focus") return t("options.sites.chip.menuFocus")
  if (trigger === "click") return t("options.sites.chip.menuClick")
  return t("options.sites.chip.menuOff")
}

/** The value of each item on a site, as the lookup and the menu that adds an item show it. */
export function effectiveValueName(
  key: SiteBehaviorKey,
  site: SiteSettings,
  vaults: VaultNames,
): string {
  switch (key) {
    case "enabled":
      return onOffName(site.enabled)
    case "menuTrigger":
      return nameOf(menuTriggerNames(), site.menuTrigger)
    case "autoSubmit":
      return onOffName(site.autoSubmit)
    case "crossSiteFrames":
      return onOffName(site.crossSiteFrames)
    case "httpAuth":
      return onOffName(site.httpAuth)
    case "takeOverPasskeys":
      return passkeysName(site.takeOverPasskeys)
    case "askSave":
      return askName(site.askSave)
    case "askUpdate":
      return askName(site.askUpdate)
    case "saveTargets":
      return site.saveTargets.length
        ? vaultListName(site.saveTargets, vaults)
        : t("options.sites.value.generalDefault")
    case "generator":
      return site.generator
        ? generatorSummary(site.generator)
        : t("options.sites.value.sameAsGenerator")
    case "vaults":
      return site.vaults
        ? vaultListName(site.vaults, vaults)
        : t("options.sites.value.allVaults")
    case "match":
      return nameOf(matchNames(), site.defaultMatch)
  }
}
