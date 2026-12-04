import { ChevronRightIcon } from "lucide-react"
import { BrandIcon } from "@/components/keyward/brand-icon"
import { connectTexts } from "@/components/keyward/connect-texts"
import type { ProviderKind, VaultInfo } from "@/lib/providers/types"

/** A large button leading to pairing, unlocking or signing in. */
export function ConnectCard({
  kind,
  title,
  details = [],
  autoFocus = false,
  onClick,
}: {
  kind: ProviderKind
  title: string
  /** Lines under the title, each cut short on its own when too long. */
  details?: readonly string[]
  autoFocus?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      // biome-ignore lint/a11y/noAutofocus: the first card is the view's only way on when nothing is unlocked.
      autoFocus={autoFocus}
      onClick={onClick}
      className="group/card flex w-full items-center gap-3 rounded-xl border border-border/80 bg-card px-3.5 py-3 text-left shadow-2xs outline-none transition-colors hover:bg-muted/70 focus-visible:border-foreground/35 focus-visible:ring-3 focus-visible:ring-foreground/6"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted group-hover/card:bg-background">
        <BrandIcon kind={kind} className="size-5" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium">{title}</span>
        {details.map((line) => (
          <span
            key={line}
            className="truncate text-xs text-muted-foreground group-hover/card:text-foreground/70 group-focus-visible/card:text-foreground/70"
          >
            {line}
          </span>
        ))}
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
      autoFocus={autoFocus}
      onClick={onClick}
    />
  )
}
