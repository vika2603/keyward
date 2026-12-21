import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { t } from "@/lib/i18n"
import type { VaultInfo } from "@/lib/providers/types"
import { BrandIcon, vaultLabel } from "./brand-icon"

/** Chooses the vault a login is saved to; each choice shows the provider's mark. */
export function VaultSelect({
  vaults,
  value,
  onChange,
  label,
  automaticLabel,
  alignItemWithTrigger,
  wrapLabels,
  onOpenChange,
}: {
  vaults: VaultInfo[]
  value: string | null
  onChange: (id: string) => void
  label: string
  /** An empty selection lets the settings page follow the first available vault. */
  automaticLabel?: string
  alignItemWithTrigger?: boolean
  wrapLabels?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  return (
    <Select
      value={value}
      onOpenChange={onOpenChange}
      onValueChange={(next) => {
        if (typeof next === "string") onChange(next)
      }}
      items={[
        ...(automaticLabel ? [{ value: "", label: automaticLabel }] : []),
        ...vaults.map((vault) => ({
          value: vault.id,
          label: vaultLabel(vault),
        })),
      ]}
      disabled={!vaults.length}
    >
      <SelectTrigger className="w-full" aria-label={label}>
        <SelectValue placeholder={t("common.noSaveTarget")}>
          {(id: string | null) => {
            if (automaticLabel && id === "") return automaticLabel
            const vault = vaults.find((candidate) => candidate.id === id)
            return vault ? (
              <span className="flex min-w-0 items-center gap-2">
                <BrandIcon kind={vault.kind} />
                <span className="truncate">{vaultLabel(vault)}</span>
              </span>
            ) : (
              t("common.noSaveTarget")
            )
          }}
        </SelectValue>
      </SelectTrigger>
      <SelectContent
        alignItemWithTrigger={alignItemWithTrigger}
        align={wrapLabels ? "end" : "center"}
        className={
          wrapLabels ? "w-max max-w-[min(22rem,calc(100vw-2rem))]" : undefined
        }
      >
        <SelectGroup>
          {automaticLabel && <SelectItem value="">{automaticLabel}</SelectItem>}
          {vaults.map((vault) => (
            <SelectItem key={vault.id} value={vault.id}>
              <BrandIcon kind={vault.kind} />
              <span
                className={
                  wrapLabels
                    ? "min-w-0 whitespace-normal [overflow-wrap:anywhere]"
                    : "truncate"
                }
              >
                {vaultLabel(vault)}
              </span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
