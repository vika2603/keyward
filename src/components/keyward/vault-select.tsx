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
import { cn } from "@/lib/utils"
import { BrandIcon, vaultLabel } from "./brand-icon"

/** Chooses the vault a login is saved to; each choice shows the provider's mark. */
export function VaultSelect({
  vaults,
  value,
  onChange,
  label,
  automaticLabel,
  loading = false,
  size = "default",
  alignItemWithTrigger,
  wrapLabels,
  open,
  onOpenChange,
  onOpenChangeComplete,
}: {
  vaults: VaultInfo[]
  value: string | null
  onChange: (id: string) => void
  label: string
  /** An empty selection lets the settings page follow the first available vault. */
  automaticLabel?: string
  /** The vaults are not known yet, so the field stays empty rather than say there are none. */
  loading?: boolean
  /** `lg` is as tall as a large button. */
  size?: "default" | "lg"
  alignItemWithTrigger?: boolean
  wrapLabels?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onOpenChangeComplete?: (open: boolean) => void
}) {
  return (
    <Select
      value={value}
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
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
      <SelectTrigger
        className={cn("w-full", size === "lg" && "data-[size=default]:h-9")}
        aria-label={label}
      >
        <SelectValue placeholder={loading ? "" : t("common.noSaveTarget")}>
          {(id: string | null) => {
            if (loading) return null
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
