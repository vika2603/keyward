import { ContextMenu } from "@base-ui/react/context-menu"
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
} from "lucide-react"
import { type RefObject, useId, useMemo } from "react"
import { callBackground, type VaultView } from "@/background/api"
import { BrandIcon, vaultLabel } from "@/components/keyward/brand-icon"
import { loadFailureMessage } from "@/components/keyward/errors"
import { notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { t } from "@/lib/i18n"
import type { LoginSummary, NoteSummary } from "@/lib/providers/types"
import type { Settings } from "@/lib/settings"
import type { View } from "../views"
import { rowsOfVault, VirtualRows } from "./all-items"
import { FoldToggle } from "./fold-toggle"
import { LockVaultButton } from "./lock-vault"

/** One vault's logins for the site or the search, under the vault's name and buttons. */
export function VaultGroup({
  vault,
  heading,
  title,
  nameFirst = false,
  density,
  scrollElement,
  open,
  onOpenChange,
  lockShown,
  onLocked,
  onOpen,
  onNavigate,
  onOpenNote,
}: {
  vault: VaultView
  /**
   * "vault" names the vault over its rows and folds them. "tab" is for a tab that names the vault
   * already, as the Passwords tab does: it says what the rows are instead, and keeps the buttons.
   */
  heading: "vault" | "tab"
  /** For the "tab" heading, what the rows are, such as the site's logins; none for search results. */
  title?: string
  /** Shows each login's name above its username, as for search results across sites. */
  nameFirst?: boolean
  density: Settings["density"]
  /** The list area, which scrolls the group's rows. */
  scrollElement: RefObject<HTMLDivElement | null>
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Gives the vault a lock of its own, for when more than one vault is unlocked. */
  lockShown: boolean
  onLocked: () => void
  onOpen: (login: LoginSummary) => void
  onNavigate?: (view: View) => void
  onOpenNote: (note: NoteSummary) => void
}) {
  const toggleId = useId()
  const rows = useMemo(() => rowsOfVault(vault), [vault])

  if (vault.status !== "ready" || vault.error) {
    const failure = loadFailureMessage(vault.errorCode)
    return (
      <section>
        <h2 className="flex min-h-9 items-center gap-1.5 px-3 pt-1.5 pb-0.5 text-xs font-medium text-muted-foreground">
          <BrandIcon kind={vault.kind} className="size-3.5" />
          <span className="min-w-0 flex-1 truncate">{vaultLabel(vault)}</span>
          {failure === null && (
            <span className="py-1.5">
              {vault.status === "ready"
                ? t("vault.failed")
                : t("vault.unavailable")}
            </span>
          )}
        </h2>
        {/* Lined up with the name: past the padding, the icon (size-3.5) and the gap (1.5). */}
        {failure !== null && (
          <p className="truncate pr-3 pb-1.5 pl-8 text-xs text-muted-foreground">
            {failure}
          </p>
        )}
      </section>
    )
  }

  const rowList = (
    <VirtualRows
      rows={rows}
      density={density}
      scrollElement={scrollElement}
      nameFirst={nameFirst}
      onChanged={onLocked}
      onNavigate={onNavigate}
      onOpenLogin={(_, login) => onOpen(login)}
      onOpenNote={(_, note) => onOpenNote(note)}
    />
  )
  const actions = (
    <>
      {vault.kind === "apple" && (
        <Button
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground"
          aria-label={t("popup.main.openPasswordsApp")}
          title={t("popup.main.openPasswordsApp")}
          onClick={() =>
            void callBackground("apple.openPasswordsApp", {}).catch(notifyError)
          }
        >
          <ExternalLinkIcon />
        </Button>
      )}
      {lockShown && <LockVaultButton vault={vault} onLocked={onLocked} />}
    </>
  )

  // Laid out as the list header of a tab that lists whole vaults. With nothing to fold, the rows show
  // whatever was folded before.
  if (heading === "tab") {
    return (
      <section>
        <div className="flex min-h-9 items-center gap-0.5 px-3 pt-2 pb-1.5">
          {title && (
            <h2 className="min-w-0 truncate text-xs font-semibold">{title}</h2>
          )}
          <span className="ml-auto shrink-0 pr-1.5 text-xs text-muted-foreground tabular-nums">
            {rows.length}
          </span>
          <span className="flex shrink-0 items-center gap-0.5">{actions}</span>
        </div>
        {rowList}
      </section>
    )
  }

  const groupHeading = (
    <h2 className="flex min-h-8 items-center gap-0.5 pr-3">
      <CollapsibleTrigger
        id={toggleId}
        title={vaultLabel(vault)}
        aria-label={vaultLabel(vault)}
        className="flex min-w-0 flex-1 items-center gap-2 self-stretch pr-1 pl-4 text-left text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <BrandIcon kind={vault.kind} className="size-3.5" />
        <span className="min-w-0 truncate">{vaultLabel(vault)}</span>
        <span aria-hidden="true" className="h-px flex-1 bg-border" />
      </CollapsibleTrigger>
      {actions}
      <FoldToggle open={open} htmlFor={toggleId} />
    </h2>
  )
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} render={<section />}>
      {/* The chevron stays last and the lock, which every group has, next to it, so both line up
          across groups; the Apple group's extra button sits further left. */}
      {vault.kind === "bitwarden" ? (
        <ContextMenu.Root>
          <ContextMenu.Trigger render={groupHeading} />
          <DropdownMenuContent
            className="w-auto min-w-44 max-w-80"
            side="right"
            sideOffset={3}
          >
            <DropdownMenuItem onClick={() => onOpenChange(!open)}>
              {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
              {t(
                open
                  ? "popup.main.filter.collapse"
                  : "popup.main.filter.expand",
              )}
            </DropdownMenuItem>
            {lockShown && (
              <LockVaultButton menu vault={vault} onLocked={onLocked} />
            )}
          </DropdownMenuContent>
        </ContextMenu.Root>
      ) : (
        groupHeading
      )}
      <CollapsibleContent>
        <div className="pt-0.5">{rowList}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}
