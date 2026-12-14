import { ChevronRightIcon } from "lucide-react"
import { useId } from "react"
import { BrandIcon } from "@/components/keyward/brand-icon"
import { connectTexts } from "@/components/keyward/connect-texts"
import type { ProviderKind, VaultInfo } from "@/lib/providers/types"

/** A large button leading to pairing, unlocking or signing in. */
export function ConnectCard({
  kind,
  title,
  details = [],
  detailsIdentify = false,
  autoFocus = false,
  onClick,
}: {
  kind: ProviderKind
  title: string
  /** Lines under the title, each cut short on its own when too long. */
  details?: readonly string[]
  /**
   * The lines tell the card apart from others with the same title, as an account's address does, so
   * they are read as part of its name; otherwise they describe it.
   */
  detailsIdentify?: boolean
  autoFocus?: boolean
  onClick: () => void
}) {
  const titleId = useId()
  const detailsId = useId()
  const describedByDetails = !detailsIdentify && details.length > 0
  return (
    <button
      type="button"
      // biome-ignore lint/a11y/noAutofocus: the first card is the view's only way on when nothing is unlocked.
      autoFocus={autoFocus}
      aria-labelledby={describedByDetails ? titleId : undefined}
      aria-describedby={describedByDetails ? detailsId : undefined}
      onClick={onClick}
      className="group/card flex w-full items-center gap-3 rounded-xl border border-border/80 bg-card px-3.5 py-3 text-left shadow-2xs outline-none transition-colors hover:border-brand/50 hover:bg-accent focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/15"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted group-hover/card:bg-background">
        <BrandIcon kind={kind} className="size-5" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span id={titleId} className="text-sm font-medium">
          {title}
        </span>
        <span id={detailsId} className="contents">
          {details.map((line) => (
            <span
              key={line}
              className="truncate text-xs text-muted-foreground group-hover/card:text-foreground/70 group-focus-visible/card:text-foreground/70"
            >
              {line}
            </span>
          ))}
        </span>
      </span>
      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
    </button>
  )
}

/** The card that pairs or sets up Passwords, or unlocks a locked Bitwarden account. */
export function LockedVaultCard({
  vault,
  autoFocus = false,
  onClick,
}: {
  vault: VaultInfo
  autoFocus?: boolean
  onClick: () => void
}) {
  const { title, details } = connectTexts(vault)
  return (
    <ConnectCard
      kind={vault.kind}
      title={title}
      details={details}
      detailsIdentify={vault.kind === "bitwarden"}
      autoFocus={autoFocus}
      onClick={onClick}
    />
  )
}
