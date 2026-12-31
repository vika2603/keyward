import { ChevronDownIcon } from "lucide-react"
import { BrandIcon } from "@/components/keyward/brand-icon"
import { Button } from "@/components/ui/button"
import * as Menu from "@/components/ui/dropdown-menu"
import { t } from "@/lib/i18n"
import type { VaultInfo } from "@/lib/providers/types"
import type { SettingsChange } from "@/lib/settings"
import { Option } from "./parts"
import { type VaultNames, vaultListName } from "./site-rule-names"
import { isVaultChecked, toggledVaults, vaultChoices } from "./vault-choices"

/** Apply to the latest selection, even when a previous checkbox edit is still saving. */
type VaultSelectionChange = (ids: readonly string[]) => string[]

export function VaultMenuItems(props: {
  setting: "vaults" | "saveTargets"
  vaults: readonly VaultInfo[]
  vaultNames: VaultNames
  ids: readonly string[]
  onChange: (change: VaultSelectionChange) => void
}) {
  const { onChange } = props
  const accounts = props.vaults
    .filter((vault) => vault.kind === "bitwarden")
    .map((vault) => vault.id)
  const choices =
    props.setting === "vaults" ? vaultChoices(props.vaults) : props.vaults
  const gone = props.ids.filter(
    (id) => !choices.some((choice) => choice.id === id),
  )
  const toggle = (id: string, checked: boolean) => {
    onChange((current) => {
      if (props.setting === "vaults")
        return toggledVaults(current, accounts, id, checked)
      const remaining = current.filter((saved) => saved !== id)
      return checked ? [...remaining, id] : remaining
    })
  }
  return (
    <>
      {choices.map((choice) => (
        <Menu.CheckboxItem
          key={choice.id}
          checked={
            props.setting === "vaults"
              ? isVaultChecked(props.ids, accounts, choice.id)
              : props.ids.includes(choice.id)
          }
          onCheckedChange={(checked) => toggle(choice.id, checked)}
        >
          <BrandIcon kind={choice.kind} className="size-4" />
          <span className="min-w-0 max-w-64 [overflow-wrap:anywhere]">
            {choice.label}
          </span>
        </Menu.CheckboxItem>
      ))}
      {gone.map((id) => (
        <Menu.CheckboxItem
          key={id}
          checked
          onCheckedChange={() => toggle(id, false)}
        >
          {vaultListName([id], props.vaultNames)}
        </Menu.CheckboxItem>
      ))}
    </>
  )
}

export function DefaultVaultSources(props: {
  vaults: readonly VaultInfo[]
  vaultNames: VaultNames
  sources: readonly string[] | null
  update: (change: SettingsChange) => void
}) {
  const allVaults = t("options.sites.value.allVaults")
  const sourceName = props.sources
    ? vaultListName(props.sources, props.vaultNames)
    : allVaults

  return (
    <Option name={t("options.fill.sources")}>
      <Menu.Root>
        <Menu.Trigger
          render={
            <Button variant="outline" className="max-w-full sm:max-w-72" />
          }
          aria-label={`${t("options.fill.sources")}: ${sourceName}`}
          title={sourceName}
        >
          <span className="truncate">{sourceName}</span>
          <ChevronDownIcon className="text-muted-foreground" />
        </Menu.Trigger>
        <Menu.Content align="end" className="w-auto min-w-44">
          <Menu.CheckboxItem
            checked={!props.sources}
            closeOnClick
            onCheckedChange={() => props.update({ defaultVaults: null })}
          >
            {allVaults}
          </Menu.CheckboxItem>
          <Menu.Separator />
          <VaultMenuItems
            setting="vaults"
            vaults={props.vaults}
            vaultNames={props.vaultNames}
            ids={props.sources ?? []}
            onChange={(change) =>
              props.update(({ defaultVaults }) => {
                const ids = change(defaultVaults ?? [])
                return { defaultVaults: ids.length ? ids : null }
              })
            }
          />
        </Menu.Content>
      </Menu.Root>
    </Option>
  )
}
