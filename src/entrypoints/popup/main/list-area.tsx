import { LockKeyholeIcon } from "lucide-react"
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useMemo,
  useState,
} from "react"
import keywardIcon from "@/assets/icon.svg"
import type { VaultView } from "@/background/api"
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
import { openConnectPage, openOptions } from "../header"
import { FolderCreatedContext } from "../navigation-context"
import { RetryLoad } from "../retry-load"
import { storedItemView, type View } from "../views"
import { ItemBrowser } from "./all-items"
import type { FolderView } from "./folder-view"
import {
  type AccountFilters,
  AccountPicker,
  GroupFilterContext,
  scopedFilters,
} from "./group-filter"
import type { ItemFilter } from "./item-list"
import { SiteAccounts } from "./site-accounts"
import type { MainListsState } from "./use-main-lists"
import { useResultAnnouncement } from "./use-result-announcement"
import { VaultGroup } from "./vault-group"

/** A centred message in the list area, with the actions that follow from it below. */
function EmptyState({
  text,
  icon,
  children,
}: {
  text?: string
  icon?: "brand" | "locked"
  children?: ReactNode
}) {
  return (
    <div className="flex min-h-full flex-col items-stretch justify-center gap-4 px-4 py-6 text-center">
      {icon === "brand" && (
        <img
          src={keywardIcon}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="mb-1 size-14 self-center rounded-2xl"
        />
      )}
      {icon === "locked" && (
        <LockKeyholeIcon
          aria-hidden="true"
          className="size-8 self-center text-brand-ink"
        />
      )}
      {text && (
        <p className="text-sm font-medium [overflow-wrap:anywhere]">{text}</p>
      )}
      {children}
    </div>
  )
}

/**
 * Ways to connect a first vault. Passwords offers its setup until this Mac has it, and is left out
 * where there is no Passwords. The cards wait for that check, so none changes or moves under the
 * pointer.
 */
function NoVault({ onNavigate }: { onNavigate: (view: View) => void }) {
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
    lists.listReady && !lists.browsable
      ? lists.listed.reduce(
          (sum, vault) =>
            sum + vault.logins.length + (vault.notes?.length ?? 0),
          0,
        )
      : null
  // A vault that failed to load says so in place of its items, which the count leaves out.
  const unsearched = lists.listed
    .filter((vault) => vault.status !== "ready" || vault.error)
    .map(vaultLabel)
  useResultAnnouncement(lists.search, listedCount, unsearched)
}

function emptyListMessage({ search, page }: MainListsState): string {
  if (search) return t("popup.main.noMatches")
  if (page) return t("popup.main.noLogins", { host: page.host })
  return t("popup.main.notWebPage")
}

interface ListAreaProps {
  folderView: FolderView
  lists: MainListsState
  density: Settings["density"]
  scrollElement: RefObject<HTMLDivElement | null>
  foldedSiteVaults: ReadonlySet<string>
  onFoldSiteVault: (vaultId: string, open: boolean) => void
  onChooseItemFilter: (filter: ItemFilter) => void
  onGroupFiltersChange: (filters: AccountFilters) => void
  onNavigate: (view: View) => void
}

/** The main list. While the next one loads it shows the last one, and after a moment a placeholder. */
export function ListArea(props: ListAreaProps) {
  const { lists, density } = props
  /** Vaults folded in the search results; here, so that a slow search does not unfold them. */
  const [searchFolds, setSearchFolds] = useState<ReadonlySet<string>>(new Set())
  useListedResults(lists)
  const slow = useDelayedNotice(!lists.listReady, 120)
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
    <HeldContent ready={lists.listReady}>
      <ReadyList
        {...props}
        searchFolds={searchFolds}
        onSearchFoldsChange={setSearchFolds}
      />
    </HeldContent>
  )
}

/** Locked vaults above or below the items of the others. */
function LockedCards({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}) {
  return (
    <div className={cn("flex flex-col gap-2 px-4", className)}>{children}</div>
  )
}

/**
 * Ways to connect, whole vaults to browse, the site's logins or search results, or why there are
 * none.
 */
function ReadyList({
  folderView,
  lists,
  density,
  scrollElement,
  foldedSiteVaults,
  onFoldSiteVault,
  onChooseItemFilter,
  onGroupFiltersChange,
  onNavigate,
  searchFolds,
  onSearchFoldsChange,
}: ListAreaProps & {
  searchFolds: ReadonlySet<string>
  onSearchFoldsChange: (folds: ReadonlySet<string>) => void
}) {
  const { filterable, activeFilters } = lists
  const changeScope = useCallback(
    (filters: AccountFilters) => {
      if (scrollElement.current) scrollElement.current.scrollTop = 0
      onGroupFiltersChange(filters)
    },
    [scrollElement, onGroupFiltersChange],
  )
  const accountPicker = lists.accounts.length > 1 &&
    (lists.account ||
      lists.accounts.some((vault) => vault.status === "ready")) && (
      <AccountPicker
        accounts={lists.accounts}
        account={lists.account}
        onSelect={(id) => changeScope(scopedFilters(id))}
      />
    )
  const groupFilterContext = useMemo(
    () => ({
      filters: activeFilters,
      vaults: filterable,
      onChange: changeScope,
      onChanged: lists.load,
    }),
    [activeFilters, filterable, changeScope, lists.load],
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
  const vaultGroup = (vault: VaultView) => (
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
      density={density}
      scrollElement={scrollElement}
      open={!(search ? searchFolds : foldedSiteVaults).has(vault.id)}
      onOpenChange={(open) => {
        if (!search) return onFoldSiteVault(vault.id, open)
        const next = new Set(searchFolds)
        if (open) next.delete(vault.id)
        else next.add(vault.id)
        onSearchFoldsChange(next)
      }}
      lockShown={lockEach}
      onNavigate={onNavigate}
      onLocked={lists.load}
      onOpen={(login) => onNavigate({ name: "detail", vault, login })}
      onOpenNote={(note) => onNavigate({ name: "note", vault, note })}
    />
  )
  if (choosing && !lists.anyVaultReady && !lists.listed.length)
    return (
      <section className="flex min-h-full flex-col justify-center gap-5 px-4 py-6">
        <h2 className="flex flex-col items-center gap-3 text-base font-semibold">
          <LockKeyholeIcon
            className="size-8 text-brand-ink"
            aria-hidden="true"
          />
          {t("popup.main.unlockTitle")}
        </h2>
        <div className="flex flex-col gap-1">{lockedCards}</div>
      </section>
    )
  const pickerRow = accountPicker && (
    <div className="flex min-h-12 items-center justify-end pr-5 pl-4">
      {accountPicker}
    </div>
  )
  // The cards start where the list would. With no vault open they take the middle of the view.
  if (
    lists.anyVaultReady &&
    !lists.listed.length &&
    !lists.shownReady &&
    lists.locked.length
  )
    return (
      <>
        {pickerRow}
        <LockedCards className={pickerRow ? undefined : "pt-2"}>
          {lockedCards}
        </LockedCards>
      </>
    )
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
        {lists.browsed
          .filter((vault) => vault.syncFailed)
          .map((vault) => (
            <p
              key={vault.id}
              role="status"
              className="px-6 py-1.5 text-xs text-muted-foreground [overflow-wrap:anywhere]"
            >
              {t("popup.main.cached", { account: vaultLabel(vault) })}
            </p>
          ))}
        <FolderCreatedContext value={folderView.onCreated}>
          <GroupFilterContext value={groupFilterContext}>
            <ItemBrowser
              accountPicker={accountPicker}
              vaults={lists.browsed}
              folderView={folderView}
              filters={lists.filters}
              search={search}
              host={lists.browserHost}
              siteItemCount={lists.siteItemCount}
              filter={lists.filter}
              onChoose={onChooseItemFilter}
              onChanged={lists.load}
              site={
                lists.listed.length ? (
                  <SiteAccounts
                    views={lists.listed}
                    host={search ? undefined : lists.page?.host}
                    render={vaultGroup}
                  />
                ) : (
                  <p className="px-6 py-1.5 text-xs text-muted-foreground">
                    {t("popup.main.noLoginsHere")}
                  </p>
                )
              }
              density={density}
              scrollElement={scrollElement}
              lockEach={lockEach}
              onNavigate={onNavigate}
              onOpenLogin={(vault, login) =>
                onNavigate({ name: "detail", vault, login })
              }
              onOpenNote={(vault, note) =>
                onNavigate({ name: "note", vault, note })
              }
              onOpenTrashed={(vault, item) =>
                onNavigate(
                  storedItemView(vault, item, {
                    trashed: {
                      editable: item.editable,
                      deletedAt: item.deletedAt,
                    },
                  }),
                )
              }
              onOpenArchived={(vault, item) =>
                onNavigate(
                  storedItemView(vault, item, {
                    archived: {
                      editable: item.editable,
                      archivedAt: item.archivedAt,
                    },
                  }),
                )
              }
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
          vaultGroup={vaultGroup}
        />
      ) : (
        <LockedCards>{lockedCards}</LockedCards>
      )}
    </>
  )
}

function SiteResults({
  lists,
  lockedCards,
  vaultGroup,
}: {
  lists: MainListsState
  lockedCards: ReactNode[]
  vaultGroup: (vault: VaultView) => ReactNode
}) {
  if (!lists.listed.length) {
    return (
      <EmptyState
        icon={lists.anyVaultReady ? undefined : "locked"}
        text={lists.shownReady ? emptyListMessage(lists) : undefined}
      >
        {lockedCards}
        {lists.appleSearchHint && (
          <p className="text-xs text-muted-foreground">
            {t("popup.main.appleSearchHint")}
          </p>
        )}
      </EmptyState>
    )
  }

  return (
    <div>
      <SiteAccounts
        views={lists.listed}
        host={lists.search ? undefined : lists.page?.host}
        render={vaultGroup}
      />
      {lists.appleSearchHint && (
        <p className="px-6 pt-2 pb-1 text-xs text-muted-foreground">
          {t("popup.main.appleSearchHint")}
        </p>
      )}
      {lockedCards.length > 0 && (
        <LockedCards className="pt-3 pb-2">{lockedCards}</LockedCards>
      )}
    </div>
  )
}
