import { SelectList } from "@/components/ui/select"
import { t } from "@/lib/i18n"
import type { VaultInfo } from "@/lib/providers/types"
import { BrandIcon, vaultLabel } from "./brand-icon"

/** Chooses the vault a login is saved to; each choice shows the provider's mark. */
export function VaultSelect(props: {
  vaults: VaultInfo[]
  value: string | null
  onChange: (id: string) => void
  label: string
  /** An empty selection lets the settings page follow the first available vault. */
  automaticLabel?: string
  /** The vaults are not known yet, so the field stays empty rather than say there are none. */
  loading?: boolean
  alignItemWithTrigger?: boolean
  wrapLabels?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onOpenChangeComplete?: (open: boolean) => void
}) {
  const {
    vaults,
    onChange,
    automaticLabel,
    loading = false,
    wrapLabels,
    ...select
  } = props
  const byId = new Map(vaults.map((vault) => [vault.id, vault]))
  const items = [
    ...(automaticLabel ? [{ value: "", label: automaticLabel }] : []),
    ...vaults.map((vault) => ({
      value: vault.id,
      label: vaultLabel(vault),
    })),
  ]
  return (
    <SelectList
      {...select}
      className="w-full"
      onValueChange={(next) => {
        if (typeof next === "string") onChange(next)
      }}
      items={items}
      disabled={!vaults.length}
      placeholder={loading ? "" : t("common.noSaveTarget")}
      listClassName={
        wrapLabels ? "w-max max-w-[min(22rem,calc(100vw-2rem))]" : undefined
      }
      align={wrapLabels ? "end" : "center"}
      renderLabel={(text, id) => {
        const vault = byId.get(id)
        return vault ? (
          <>
            <BrandIcon kind={vault.kind} />
            <span
              title={text}
              className={
                wrapLabels
                  ? "min-w-0 whitespace-normal [overflow-wrap:anywhere]"
                  : "truncate"
              }
            >
              {text}
            </span>
          </>
        ) : (
          text
        )
      }}
    >
      {(id: string | null) => {
        if (loading) return null
        if (automaticLabel && id === "") return automaticLabel
        const vault = id === null ? undefined : byId.get(id)
        return vault ? (
          <span className="flex min-w-0 items-center gap-2">
            <BrandIcon kind={vault.kind} />
            <span className="truncate">{vaultLabel(vault)}</span>
          </span>
        ) : (
          t("common.noSaveTarget")
        )
      }}
    </SelectList>
  )
}
