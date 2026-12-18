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
import { LoginListSkeleton } from "@/components/keyward/loading"
import { usePasswordsAvailability } from "@/components/keyward/passwords-setup"
import { SiteIcon } from "@/components/keyward/site-icon"
import { t } from "@/lib/i18n"
import type { Settings } from "@/lib/settings"
import { ConnectCard, LockedVaultCard } from "../connect-card"
import { openConnectPage, openOptions } from "../header"
import { RetryLoad } from "../retry-load"
import { storedItemView, type View } from "../views"
import { ItemBrowser, type ItemFilter } from "./all-items"
import type { FolderView } from "./folder-view"
import {
  type AccountFilters,
  AccountPicker,
  GroupFilterContext,
  scopedFilters,
} from "./group-filter"
import type { MainListsState } from "./use-main-lists"
import { useResultAnnouncement } from "./use-result-announcement"
import { VaultGroup } from "./vault-group"

/** A centred message in the list area, with the actions that follow from it below. */
function EmptyState({
  text,
  icon,
  children,
}: {
  text: string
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
      <p className="text-sm font-medium [overflow-wrap:anywhere]">{text}</p>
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
  if (!passwords)
    return <EmptyState icon="brand" text={t("popup.main.noVault")} />
  const appleShown = passwords === "needsSetup" || passwords === "ready"
  // The first card takes the focus, as the view offers nothing else to do.
  return (
    <EmptyState icon="brand" text={t("popup.main.noVault")}>
      {passwords === "needsSetup" && (
        <ConnectCard
          kind="apple"
          title={t("pairing.setUp.title")}
          details={[t("vault.setUpDetail")]}
          autoFocus
          onClick={openConnectPage}
        />
      )}
      {passwords === "ready" && (
        <ConnectCard
          kind="apple"
          title={t("popup.main.pairApple")}
          details={[t("popup.main.pairAppleDetail")]}
          autoFocus
          onClick={() => onNavigate({ name: "connect", kind: "apple" })}
        />
      )}
      <ConnectCard
        kind="bitwarden"
        title={t("popup.main.signInBitwarden")}
        autoFocus={!appleShown}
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

function emptyListMessage({
  search,
  shownReady,
  page,
}: MainListsState): string {
  if (search) return t("popup.main.noResults", { query: search })
  if (!shownReady) return t("popup.main.connectHint")
  if (page) return t("popup.main.noLogins", { host: page.host })
  return t("popup.main.notWebPage")
}

/**
 * What the main list shows: a placeholder while it loads, ways to connect, whole vaults to browse,
 * the site's logins or search results, or why there are none.
 */
export function ListArea({
  folderView,
  lists,
  density,
  scrollElement,
  foldedSiteVaults,
  onFoldSiteVault,
  onChooseItemFilter,
  onGroupFiltersChange,
  onNavigate,
}: {
  folderView: FolderView
  lists: MainListsState
  density: Settings["density"]
  scrollElement: RefObject<HTMLDivElement | null>
  foldedSiteVaults: ReadonlySet<string>
  onFoldSiteVault: (vaultId: string, open: boolean) => void
  onChooseItemFilter: (filter: ItemFilter) => void
  onGroupFiltersChange: (filters: AccountFilters) => void
  onNavigate: (view: View) => void
}) {
  const { filterable, activeFilters } = lists
  const [searchFolds, setSearchFolds] = useState<ReadonlySet<string>>(new Set())
  const changeScope = useCallback(
    (filters: AccountFilters) => {
      if (scrollElement.current) scrollElement.current.scrollTop = 0
      onGroupFiltersChange(filters)
    },
    [scrollElement, onGroupFiltersChange],
  )
  const accountPicker = lists.accounts.length > 1 && lists.anyVaultReady && (
    <AccountPicker
      accounts={lists.accounts}
      account={lists.account}
      onLocked={lists.load}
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
  useListedResults(lists)
  if (!lists.listReady)
    return lists.failed ? (
      <RetryLoad onRetry={lists.load} />
    ) : (
      <div className="animate-in fade-in-0 fill-mode-backwards [animation-delay:120ms] duration-75 motion-reduce:animate-none">
        <LoginListSkeleton compact={density === "compact"} />
      </div>
    )

  if (!lists.vaults.length) return <NoVault onNavigate={onNavigate} />

  const { search, page } = lists
  // With one vault unlocked, the header's Lock all locks it.
  const lockEach =
    lists.vaults.filter((vault) => vault.status === "ready").length > 1
  // With nothing unlocked there is no search box, and the first card takes the focus instead.
  const lockedCards = lists.locked.map((vault, index) => (
    <LockedVaultCard
      key={vault.id}
      vault={vault}
      autoFocus={index === 0 && !lists.anyVaultReady}
      onClick={() =>
        vault.needsSetup
          ? openConnectPage()
          : onNavigate({ name: "connect", kind: vault.kind, vaultId: vault.id })
      }
    />
  ))
  const vaultGroup = (vault: VaultView, heading: "vault" | "tab") => (
    <VaultGroup
      key={vault.id}
      vault={{
        ...vault,
        groups:
          filterable.find((entry) => entry.id === vault.id)?.groups ??
          vault.groups,
      }}
      heading={heading}
      title={
        heading === "tab" && !search && page
          ? t("popup.main.currentSite", { host: page.host })
          : undefined
      }
      nameFirst={Boolean(search)}
      density={density}
      scrollElement={scrollElement}
      open={!(search ? searchFolds : foldedSiteVaults).has(vault.id)}
      onOpenChange={(open) => {
        if (!search) return onFoldSiteVault(vault.id, open)
        const next = new Set(searchFolds)
        if (open) next.delete(vault.id)
        else next.add(vault.id)
        setSearchFolds(next)
      }}
      lockShown={lockEach}
      onNavigate={onNavigate}
      onLocked={lists.load}
      onOpen={(login) => onNavigate({ name: "detail", vault, login })}
      onOpenNote={(note) => onNavigate({ name: "note", vault, note })}
    />
  )
  if (lists.account && lists.locked.length)
    return (
      <div className="flex flex-col gap-2 px-3 py-2">
        <div className="flex justify-end">{accountPicker}</div>
        {lockedCards}
      </div>
    )
  if (lists.browsable) {
    return (
      <div>
        {lockedCards.length > 0 && (
          <div className="flex flex-col gap-2 px-3 pt-3">{lockedCards}</div>
        )}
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
                lists.listed.map((vault) => vaultGroup(vault, "vault"))
              ) : (
                <p className="px-3 py-1.5 text-xs text-muted-foreground">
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
      </div>
    )
  }

  return (
    <>
      {accountPicker && (
        <div className="flex justify-end px-4 py-2">{accountPicker}</div>
      )}
      <SiteResults
        lists={lists}
        lockedCards={lockedCards}
        vaultGroup={vaultGroup}
      />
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
  vaultGroup: (vault: VaultView, heading: "vault" | "tab") => ReactNode
}) {
  const { search, page } = lists
  if (!lists.listed.length) {
    return (
      <EmptyState
        icon={lists.anyVaultReady ? undefined : "locked"}
        text={emptyListMessage(lists)}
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
      {!search && page && lists.activeTab !== "apple" && (
        <h2 className="flex items-center gap-2 px-4 py-2 text-base font-semibold tracking-tight">
          <SiteIcon host={page.host} className="size-6 rounded-md" />
          <button
            type="button"
            title={t("options.sites.forHost", { host: page.host })}
            aria-label={t("options.sites.forHost", { host: page.host })}
            onClick={() =>
              openOptions(`sites?host=${encodeURIComponent(page.host)}`)
            }
            className="truncate rounded-sm hover:text-accent-foreground"
          >
            {page.host}
          </button>
        </h2>
      )}
      {lists.listed.map((vault) =>
        vaultGroup(vault, lists.activeTab === "apple" ? "tab" : "vault"),
      )}
      {lists.appleSearchHint && (
        <p className="px-3 pt-2 pb-1 text-xs text-muted-foreground">
          {t("popup.main.appleSearchHint")}
        </p>
      )}
      {lockedCards.length > 0 && (
        <div className="flex flex-col gap-2 px-3 pt-3 pb-2">{lockedCards}</div>
      )}
    </div>
  )
}
