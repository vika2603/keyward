import { GlobeIcon, LockKeyholeIcon, SearchXIcon } from "lucide-react"
import {
  type ReactNode,
  type RefObject,
  useContext,
  useMemo,
  useState,
} from "react"
import keywardIcon from "@/assets/icon.svg"
import { vaultLabel } from "@/components/keyward/brand-icon"
import { HeldContent } from "@/components/keyward/held-content"
import { LoginListSkeleton } from "@/components/keyward/loading"
import { usePasswordsAvailability } from "@/components/keyward/passwords-setup"
import { Button } from "@/components/ui/button"
import { useDelayedNotice } from "@/hooks/use-delayed-notice"
import { t } from "@/lib/i18n"
import type { Settings } from "@/lib/settings"
import { cn } from "@/lib/utils"
import { ConnectCard, LockedVaultCard } from "../connect-card"
import { openConnectPage, useOpenOptions } from "../header"
import { FolderCreatedContext, PanelSelection } from "../navigation-context"
import { RetryLoad } from "../retry-load"
import type { View } from "../views"
import { type AccountFilters, scopedFilters } from "./account-filters"
import { ItemBrowser } from "./all-items"
import type { FolderView } from "./folder-view"
import { AccountPicker, GroupFilterContext } from "./group-filter"
import type { ItemFilter } from "./item-list"
import { type ListPlace, listedItemKey, usePlaceState } from "./list-place"
import { SiteAccounts } from "./site-accounts"
import type { MainListsState } from "./use-main-lists"
import { useResultAnnouncement } from "./use-result-announcement"
import { VaultGroup } from "./vault-group"

/** A centred message in the list area, with the actions that follow from it below. */
function EmptyState(props: {
  text?: string
  icon?: "brand" | "locked" | "site" | "search"
  children?: ReactNode
}) {
  return (
    <div className="mx-auto flex min-h-full w-full max-w-md flex-col items-stretch justify-center gap-4 px-4 pt-6 pb-[clamp(1.5rem,12vh,8rem)] text-center">
      {props.icon === "brand" && (
        <img
          src={keywardIcon}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="mb-1 size-14 self-center rounded-2xl"
        />
      )}
      {props.icon === "locked" && (
        <LockKeyholeIcon
          aria-hidden="true"
          className="size-8 self-center text-brand-ink"
        />
      )}
      {props.icon === "site" && (
        <GlobeIcon
          aria-hidden="true"
          className="size-8 self-center text-muted-foreground"
        />
      )}
      {props.icon === "search" && (
        <SearchXIcon
          aria-hidden="true"
          className="size-7 self-center text-muted-foreground"
        />
      )}
      {props.text && (
        <p className="text-sm font-medium [overflow-wrap:anywhere]">
          {props.text}
        </p>
      )}
      {props.children}
    </div>
  )
}

/**
 * Ways to connect a first vault. Passwords offers its setup until this Mac has it, and is left out
 * where there is no Passwords. The cards wait for that check, so none changes or moves under the
 * pointer.
 */
function NoVault({ onNavigate }: { onNavigate: (view: View) => void }) {
  const openOptions = useOpenOptions()
  const passwords = usePasswordsAvailability()
  if (!passwords) return <EmptyState icon="brand" />
  return (
    <EmptyState icon="brand">
      {passwords === "needsSetup" && (
        <ConnectCard
          kind="apple"
          title={t("pairing.setUp.title")}
          details={[t("vault.setUpDetail")]}
          onClick={openConnectPage}
        />
      )}
      {passwords === "ready" && (
        <ConnectCard
          kind="apple"
          title={t("popup.main.pairApple")}
          details={[t("popup.main.pairAppleDetail")]}
          onClick={() => onNavigate({ name: "connect", kind: "apple" })}
        />
      )}
      <ConnectCard
        kind="bitwarden"
        title={t("popup.main.signInBitwarden")}
        onClick={() => openOptions("onboard")}
      />
    </EmptyState>
  )
}

function useListedResults(lists: MainListsState) {
  // Whole vaults count their results in the item browser.
  const listedCount =
    lists.listReady && !lists.browsable ? lists.siteItemCount : null
  // A vault that failed to load says so in place of its items, which the count leaves out.
  const unsearched = lists.listed
    .filter((vault) => vault.status !== "ready" || vault.error)
    .map(vaultLabel)
  useResultAnnouncement(lists.search, listedCount, unsearched)
}

function emptyListMessage({ search, page }: MainListsState): string {
  if (search) return t("popup.main.noMatches")
  if (page) return t("popup.main.noLoginsHere")
  return t("popup.main.notWebPage")
}

interface ListAreaProps {
  folderView: FolderView
  lists: MainListsState
  density: Settings["density"]
  scrollElement: RefObject<HTMLDivElement | null>
  place: ListPlace
  onChooseItemFilter: (filter: ItemFilter) => void
  onGroupFiltersChange: (filters: AccountFilters) => void
  onNavigate: (view: View) => void
}

/** A query may hold inert rows only inside the same page, account and vault scope. */
export function ListArea(props: ListAreaProps) {
  const { lists, density, place } = props
  const site = usePlaceState(place, "foldedSiteVaults")
  /** Vaults folded in the search results; here, so that a slow search does not unfold them. */
  const search = useState<ReadonlySet<string>>(() => new Set())
  const [folded, setFolded] = lists.search ? search : site
  useListedResults(lists)
  const slow = useDelayedNotice(!lists.listReady && !lists.search, 120)
  if (!lists.listReady && lists.failed)
    return <RetryLoad onRetry={lists.load} />
  if (slow)
    return (
      <LoginListSkeleton
        compact={density === "compact"}
        // Shown at once, as a placeholder's own delay has passed already.
        className="px-4 [&_[data-slot=skeleton]]:animate-pulse"
      />
    )
  return (
    <HeldContent scope={lists.listScope} ready={lists.listReady}>
      <ReadyList {...props} folded={folded} setFolded={setFolded} />
    </HeldContent>
  )
}

/** Locked vaults above or below the items of the others. */
function LockedCards(props: { className?: string; children: ReactNode }) {
  return (
    <div className={cn("flex flex-col gap-2 px-4", props.className)}>
      {props.children}
    </div>
  )
}

/**
 * Ways to connect, whole vaults to browse, the site's logins or search results, or why there are
 * none.
 */
function ReadyList(
  props: ListAreaProps & {
    folded: ReadonlySet<string>
    setFolded: (folds: ReadonlySet<string>) => void
  },
) {
  const { lists, onGroupFiltersChange, onNavigate, setFolded } = props
  const { filterable, activeFilters } = lists
  const selected = useContext(PanelSelection)
  const accountPicker = lists.accounts.length > 1 &&
    (lists.account ||
      lists.accounts.some((vault) => vault.status === "ready")) && (
      <AccountPicker
        accounts={lists.accounts}
        account={lists.account}
        onSelect={(id) => onGroupFiltersChange(scopedFilters(id))}
      />
    )
  const groupFilterContext = useMemo(
    () => ({
      filters: activeFilters,
      vaults: filterable,
      onChange: onGroupFiltersChange,
      onChanged: lists.load,
    }),
    [activeFilters, filterable, onGroupFiltersChange, lists.load],
  )
  if (!lists.vaults.length) return <NoVault onNavigate={onNavigate} />

  const { search } = lists
  // With one vault unlocked, the header's Lock all locks it.
  const lockEach =
    lists.vaults.filter((vault) => vault.status === "ready").length > 1
  const choosing = lists.locked.length > 1
  const lockedCards = lists.locked.map((vault) => (
    <LockedVaultCard
      key={vault.id}
      vault={vault}
      choosing={choosing}
      onClick={() =>
        vault.needsSetup
          ? openConnectPage()
          : onNavigate({ name: "connect", kind: vault.kind, vaultId: vault.id })
      }
    />
  ))
  const siteAccounts = (
    <SiteAccounts
      views={lists.listed}
      host={search ? undefined : lists.page?.host}
      render={(vault) => (
        <VaultGroup
          key={vault.id}
          vault={{
            ...vault,
            groups:
              filterable.find((entry) => entry.id === vault.id)?.groups ??
              vault.groups,
          }}
          grouped={lists.listed.length > 1}
          nameFirst={Boolean(search) && vault.kind !== "apple"}
          density={props.density}
          scrollElement={props.scrollElement}
          open={!props.folded.has(vault.id)}
          onOpenChange={(open) => {
            if (
              !open &&
              selected &&
              [...vault.logins, ...(vault.notes ?? [])].some(
                (item) => listedItemKey(vault.id, item.id) === selected,
              )
            )
              onNavigate({ name: "main" })
            const next = new Set(props.folded)
            if (open) next.delete(vault.id)
            else next.add(vault.id)
            setFolded(next)
          }}
          lockShown={lockEach}
          onNavigate={onNavigate}
          onLocked={lists.load}
        />
      )}
    />
  )
  const pickerRow = accountPicker && (
    <div className="flex min-h-12 items-center justify-end pr-5 pl-4">
      {accountPicker}
    </div>
  )
  if (!lists.scopeReady && !lists.listed.length && lockedCards.length) {
    return (
      <section className="flex min-h-full flex-col">
        {pickerRow}
        <div className="mx-auto w-full max-w-md px-5 pt-[clamp(1.5rem,10vh,6rem)] pb-6">
          <h2 className="mb-5 flex items-center gap-2.5 text-lg font-semibold tracking-tight">
            <LockKeyholeIcon
              className="size-5 text-brand-ink"
              aria-hidden="true"
            />
            {t("popup.main.unlockTitle")}
          </h2>
          <div className="divide-y divide-border/70 overflow-hidden rounded-xl border bg-muted/20 [&>button]:rounded-none [&>button]:px-4 [&>button]:py-3.5 [&>button]:focus-visible:ring-inset">
            {lockedCards}
          </div>
        </div>
      </section>
    )
  }
  // A failed account must not silently disappear from All accounts or look empty.
  const failures = lists.failedAccounts
  const retry = (lists.libraryFailed || failures.length > 0) && (
    <div className="flex items-center gap-2 py-2 pr-4 pl-6 text-sm">
      <div className="min-w-0 flex-1">
        {failures.map((vault) => (
          <p key={vault.id} className="truncate" title={vaultLabel(vault)}>
            {vaultLabel(vault)}
          </p>
        ))}
        <p className="text-muted-foreground">{t("vault.failed")}</p>
      </div>
      <Button size="sm" variant="outline" onClick={lists.load}>
        {t("common.retry")}
      </Button>
    </div>
  )
  if (lists.browsable) {
    return (
      <div>
        {retry}
        {lockedCards.length > 0 && (
          <LockedCards className="pt-2">{lockedCards}</LockedCards>
        )}
        <FolderCreatedContext value={props.folderView.onCreated}>
          <GroupFilterContext value={groupFilterContext}>
            <ItemBrowser
              accountPicker={accountPicker}
              vaults={lists.browsed}
              folderView={props.folderView}
              filters={lists.filters}
              search={search}
              host={lists.browserHost}
              siteItemCount={lists.siteItemCount}
              filter={lists.filter}
              onChoose={props.onChooseItemFilter}
              onChanged={lists.load}
              site={
                lists.listed.length ? (
                  siteAccounts
                ) : (
                  <p className="px-6 py-1.5 text-xs text-muted-foreground">
                    {t("popup.main.noLoginsHere")}
                  </p>
                )
              }
              density={props.density}
              scrollElement={props.scrollElement}
              lockEach={lockEach}
              onNavigate={onNavigate}
            />
          </GroupFilterContext>
        </FolderCreatedContext>
      </div>
    )
  }

  return (
    <>
      {pickerRow}
      {retry}
      {!retry || (lists.activeTab === "all" && lists.siteItemCount > 0) ? (
        <SiteResults
          lists={lists}
          lockedCards={lockedCards}
          siteAccounts={siteAccounts}
        />
      ) : (
        <LockedCards>{lockedCards}</LockedCards>
      )}
    </>
  )
}

function SiteResults(props: {
  lists: MainListsState
  lockedCards: ReactNode[]
  siteAccounts: ReactNode
}) {
  const { lists } = props
  if (!lists.listed.length) {
    const emptyIcon = lists.search ? "search" : "site"
    return (
      <EmptyState
        icon={lists.anyVaultReady ? emptyIcon : "locked"}
        text={lists.shownReady ? emptyListMessage(lists) : undefined}
      >
        {props.lockedCards}
      </EmptyState>
    )
  }

  return (
    <div>
      {props.siteAccounts}

      {props.lockedCards.length > 0 && (
        <LockedCards className="pt-3 pb-2">{props.lockedCards}</LockedCards>
      )}
    </div>
  )
}
