import { ChevronDownIcon } from "lucide-react"
import { BrandIcon } from "@/components/keyward/brand-icon"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { t } from "@/lib/i18n"
import type { VaultInfo } from "@/lib/providers/types"
import type { SettingsChange } from "@/lib/settings"
import { Option } from "./parts"
import { type VaultNames, vaultListName } from "./site-rule-names"
import { isVaultChecked, toggledVaults, vaultChoices } from "./vault-choices"

/** Apply to the latest selection, even when a previous checkbox edit is still saving. */
type VaultSelectionChange = (ids: readonly string[]) => string[]

export function VaultMenuItems({
  setting,
  vaults,
  vaultNames,
  ids,
  onChange,
}: {
  setting: "vaults" | "saveTargets"
  vaults: readonly VaultInfo[]
  vaultNames: VaultNames
  ids: readonly string[]
  onChange: (change: VaultSelectionChange) => void
}) {
  const accounts = vaults
    .filter((vault) => vault.kind === "bitwarden")
    .map((vault) => vault.id)
  const choices = setting === "vaults" ? vaultChoices(vaults) : vaults
  const gone = ids.filter((id) => !choices.some((choice) => choice.id === id))
  const toggle = (id: string, checked: boolean) => {
    onChange((current) => {
      if (setting === "vaults")
        return toggledVaults(current, accounts, id, checked)
      const remaining = current.filter((saved) => saved !== id)
      return checked ? [...remaining, id] : remaining
    })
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

export function DefaultVaultSources({
  vaults,
  vaultNames,
  sources,
  update,
}: {
  vaults: readonly VaultInfo[]
  vaultNames: VaultNames
  sources: readonly string[] | null
  update: (change: SettingsChange) => void
}) {
  const allVaults = t("options.sites.value.allVaults")
  const sourceName = sources ? vaultListName(sources, vaultNames) : allVaults

  return (
    <Option name={t("options.fill.sources")}>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="outline"
              className="max-w-full border-input pr-2 font-normal sm:max-w-72"
            />
          }
          aria-label={`${t("options.fill.sources")}: ${sourceName}`}
          title={sourceName}
        >
          <span className="truncate">{sourceName}</span>
          <ChevronDownIcon className="text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-44">
          <DropdownMenuCheckboxItem
            checked={!sources}
            closeOnClick
            onCheckedChange={() => update({ defaultVaults: null })}
          >
            {allVaults}
          </DropdownMenuCheckboxItem>
          <DropdownMenuSeparator />
          <VaultMenuItems
            setting="vaults"
            vaults={vaults}
            vaultNames={vaultNames}
            ids={sources ?? []}
            onChange={(change) =>
              update(({ defaultVaults }) => {
                const ids = change(defaultVaults ?? [])
                return { defaultVaults: ids.length ? ids : null }
              })
            }
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </Option>
  )
}
