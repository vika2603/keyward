import { PlusIcon } from "lucide-react"
import { type ReactNode, type RefObject, useMemo } from "react"
import keywardIcon from "@/assets/icon.svg"
import type { VaultView } from "@/background/api"
import { FADE_IN, LoginListSkeleton } from "@/components/keyward/loading"
import { usePasswordsAvailability } from "@/components/keyward/passwords-setup"
import { Button } from "@/components/ui/button"
import { t } from "@/lib/i18n"
import type { Settings } from "@/lib/settings"
import { ConnectCard, LockedVaultCard } from "../connect-card"
import { openConnectPage, openOptions } from "../header"
import type { View } from "../views"
import { ItemBrowser, type ItemFilter } from "./all-items"
import { type AccountFilters, GroupFilterContext } from "./group-filter"
import type { MainListsState } from "./use-main-lists"
import { useResultAnnouncement } from "./use-result-announcement"
import { VaultGroup } from "./vault-group"

/** A centred message in the list area, with the actions that follow from it below. */
function EmptyState({
  text,
  icon = false,
  children,
}: {
  text: string
  /** Shows Keyward's icon above, for the views before anything is connected. */
  icon?: boolean
  children?: ReactNode
}) {
  return (
    <div className="flex h-full flex-col items-stretch justify-center gap-4 px-4 pb-12 text-center">
      {icon && (
        <img
          src={keywardIcon}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="mb-1 size-14 self-center rounded-2xl"
        />
      )}
      <p className="text-sm text-muted-foreground">{text}</p>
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
  if (!passwords) return <EmptyState icon text={t("popup.main.noVault")} />
  const appleShown = passwords === "needsSetup" || passwords === "ready"
  // The first card takes the focus, as the view offers nothing else to do.
  return (
    <EmptyState icon text={t("popup.main.noVault")}>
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

/**
 * What the main list shows: a placeholder while it loads, ways to connect, whole vaults to browse,
 * the site's logins or search results, or why there are none.
 */
export function ListArea({
  lists,
  density,
  scrollElement,
  foldedSiteVaults,
  onFoldSiteVault,
  itemFilter,
  onChooseItemFilter,
  groupFilters,
  onGroupFiltersChange,
  onNavigate,
}: {
  lists: MainListsState
  density: Settings["density"]
  scrollElement: RefObject<HTMLDivElement | null>
  foldedSiteVaults: ReadonlySet<string>
  onFoldSiteVault: (vaultId: string, open: boolean) => void
  itemFilter: ItemFilter | null
  onChooseItemFilter: (filter: ItemFilter) => void
  groupFilters: AccountFilters
  onGroupFiltersChange: (filters: AccountFilters) => void
  onNavigate: (view: View) => void
}) {
  const { filterable } = lists
  const groupFilterContext = useMemo(
    () => ({
      filters: groupFilters,
      vaults: filterable,
      onChange: onGroupFiltersChange,
      onChanged: lists.load,
    }),
    [groupFilters, filterable, onGroupFiltersChange, lists.load],
  )
  // Whole vaults count their results in the item browser.
  const listedCount =
    lists.listReady && !lists.browsable
      ? lists.listed.reduce(
          (sum, vault) =>
            sum + vault.logins.length + (vault.notes?.length ?? 0),
          0,
        )
      : null
  useResultAnnouncement(lists.search, listedCount)

  if (!lists.listReady)
    return lists.failed ? null : (
      <LoginListSkeleton compact={density === "compact"} />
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
      vault={vault}
      heading={heading}
      title={
        heading === "tab" && !search && page
          ? t("popup.main.currentSite", { host: page.host })
          : undefined
      }
      nameFirst={Boolean(search)}
      density={density}
      scrollElement={scrollElement}
      open={!foldedSiteVaults.has(vault.id)}
      onOpenChange={(open) => onFoldSiteVault(vault.id, open)}
      lockShown={lockEach}
      onLocked={lists.load}
      onOpen={(login) => onNavigate({ name: "detail", vault, login })}
      onOpenNote={(note) => onNavigate({ name: "note", vault, note })}
    />
  )
  if (lists.browsable) {
    return (
      <div className={FADE_IN}>
        {lockedCards.length > 0 && (
          <div className="flex flex-col gap-2 px-3 pt-3">{lockedCards}</div>
        )}
        <GroupFilterContext value={groupFilterContext}>
          <ItemBrowser
            vaults={lists.browsed}
            allVaults={filterable}
            search={search}
            host={page?.host ?? null}
            siteItemCount={lists.siteItemCount}
            chosen={itemFilter}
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
            onOpenLogin={(vault, login) =>
              onNavigate({ name: "detail", vault, login })
            }
            onOpenNote={(vault, note) =>
              onNavigate({ name: "note", vault, note })
            }
            onOpenTrashed={(vault, item) => {
              const trashed = {
                editable: item.editable,
                deletedAt: item.deletedAt,
              }
              if (item.kind === "note") {
                onNavigate({
                  name: "note",
                  vault,
                  note: { id: item.id, name: item.name },
                  trashed,
                })
              } else {
                onNavigate({
                  name: "detail",
                  vault,
                  login: {
                    id: item.id,
                    username: item.username ?? "",
                    title: item.name,
                    host: item.host,
                  },
                  trashed,
                })
              }
            }}
            onOpenArchived={(vault, item) => {
              const archived = {
                editable: item.editable,
                archivedAt: item.archivedAt,
              }
              if (item.kind === "note") {
                onNavigate({
                  name: "note",
                  vault,
                  note: { id: item.id, name: item.name },
                  archived,
                })
              } else {
                onNavigate({
                  name: "detail",
                  vault,
                  login: {
                    id: item.id,
                    username: item.username ?? "",
                    title: item.name,
                    host: item.host,
                  },
                  archived,
                })
              }
            }}
          />
        </GroupFilterContext>
      </div>
    )
  }

  if (!lists.listed.length) {
    let emptyMessage: string
    if (search) emptyMessage = t("popup.main.noResults", { query: search })
    else if (!lists.shownReady) emptyMessage = t("popup.main.connectHint")
    else if (page) emptyMessage = t("popup.main.noLogins", { host: page.host })
    else emptyMessage = t("popup.main.notWebPage")
    return (
      <EmptyState icon={!lists.anyVaultReady} text={emptyMessage}>
        {lockedCards}
        {lists.appleSearchHint && (
          <p className="text-xs text-muted-foreground">
            {t("popup.main.appleSearchHint")}
          </p>
        )}
        {lists.shownReady && !search && (
          <Button
            variant="outline"
            className="self-center"
            onClick={() => onNavigate({ name: "add" })}
          >
            <PlusIcon />
            {t("popup.add.title")}
          </Button>
        )}
      </EmptyState>
    )
  }

  return (
    <div className={FADE_IN}>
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
