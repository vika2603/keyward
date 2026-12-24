import { ChevronRightIcon, LockKeyholeIcon } from "lucide-react"
import { useId } from "react"
import { BrandIcon, providerName } from "@/components/keyward/brand-icon"
import { connectTexts } from "@/components/keyward/connect-texts"
import { t } from "@/lib/i18n"
import type { ProviderKind, VaultInfo } from "@/lib/providers/types"

/** A large button leading to pairing, unlocking or signing in. */
export function ConnectCard({
  kind,
  title,
  details = [],
  detailsIdentify = false,
  action,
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
  action?: string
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
      aria-label={action ? [action, title, ...details].join(" ") : undefined}
      aria-labelledby={describedByDetails ? titleId : undefined}
      aria-describedby={describedByDetails ? detailsId : undefined}
      onClick={onClick}
      className="group/card flex w-full items-center gap-3 rounded-lg px-2.5 py-3 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent-pressed focus-visible:ring-1 focus-visible:ring-brand-ink/25"
    >
      <BrandIcon kind={kind} className="size-6 shrink-0" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          id={titleId}
          className="text-sm font-medium [overflow-wrap:anywhere]"
        >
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
      {action ? (
        <LockKeyholeIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
      ) : (
        <ChevronRightIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
      )}
    </button>
  )
}

/** The card that pairs or sets up Passwords, or unlocks a locked Bitwarden account. */
export function LockedVaultCard({
  vault,
  choosing = false,
  autoFocus = false,
  onClick,
}: {
  vault: VaultInfo
  choosing?: boolean
  autoFocus?: boolean
  onClick: () => void
}) {
  const { title, details } = connectTexts(vault)
  if (vault.kind === "bitwarden" && (choosing || details.length > 1)) {
    const [account, server] = details
    return (
      <ConnectCard
        kind={vault.kind}
        action={title}
        title={server || account || vault.label}
        details={[server && account ? account : providerName(vault.kind)]}
        detailsIdentify
        autoFocus={autoFocus}
        onClick={onClick}
      />
    )
  }
  if (choosing && vault.kind === "apple" && !vault.needsSetup)
    return (
      <ConnectCard
        kind="apple"
        title={providerName(vault.kind)}
        details={[t("popup.main.pairMac")]}
        autoFocus={autoFocus}
        onClick={onClick}
      />
    )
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
