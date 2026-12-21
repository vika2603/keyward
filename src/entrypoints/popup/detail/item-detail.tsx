import { ChevronRightIcon, PencilIcon } from "lucide-react"
import { createContext, type ReactNode, useContext, useState } from "react"
import { BrandIcon, vaultLabel } from "@/components/keyward/brand-icon"
import { formatDate } from "@/components/keyward/format"
import { t } from "@/lib/i18n"
import type {
  CustomField,
  ItemLocation,
  VaultInfo,
} from "@/lib/providers/types"
import { BackHeader } from "../header"
import type { GroupFilter } from "../main/group-filter"
import type { ArchiveInfo, TrashInfo } from "../views"
import {
  ArchiveActions,
  CustomFieldRow,
  FavoriteButton,
  IconButton,
  InfoRow,
  Section,
  TrashActions,
  toggled,
} from "./detail-parts"
import { ItemActionsMenu } from "./item-actions-menu"

/**
 * A login's or note's header: back, and the star and edit buttons once the details tell. A vault
 * that changes only a login's username and password still gets the edit button.
 */
export function ItemDetailHeader({
  title,
  vaultId,
  itemId,
  details,
  onFavoriteChange,
  onBack,
  onEdit,
  name,
  onDelete,
  onTransfer,
}: {
  title: string
  vaultId: string
  itemId: string
  details: {
    favorite?: boolean
    editable: boolean
    canUpdatePassword?: boolean
  } | null
  onFavoriteChange: (favorite: boolean) => void
  onBack: () => void
  onEdit: () => void
  name: string
  onDelete?: () => Promise<boolean>
  onTransfer?: () => void
}) {
  return (
    <BackHeader focusTitle title={title} onBack={onBack}>
      {details?.favorite !== undefined && (
        <FavoriteButton
          vaultId={vaultId}
          itemId={itemId}
          favorite={details.favorite}
          onChange={onFavoriteChange}
        />
      )}
      {(details?.editable || details?.canUpdatePassword) && (
        <IconButton label={t("popup.detail.edit")} onClick={onEdit}>
          <PencilIcon />
        </IconButton>
      )}
      <ItemActionsMenu
        vaultId={vaultId}
        itemId={itemId}
        name={name}
        onDone={onBack}
        onTransfer={onTransfer}
        onDelete={details?.editable ? onDelete : undefined}
      />
    </BackHeader>
  )
}

/**
 * The item's icon and name, over its details. The name wraps to be read in full; as tall as the
 * size-10 icon at least, so one line sits beside the icon's middle and more start at its top.
 */
export function ItemTitle({ icon, name }: { icon: ReactNode; name: string }) {
  return (
    <div className="flex items-start gap-3">
      {icon}
      <span className="flex min-h-8 min-w-0 items-center text-lg font-semibold [overflow-wrap:anywhere]">
        {name}
      </span>
    </div>
  )
}

/** The item's custom fields, each hidden one masked until it is shown. */
export function CustomFieldsSection({ fields }: { fields: CustomField[] }) {
  /** Indexes of the hidden fields the user revealed. */
  const [shownFields, setShownFields] = useState<ReadonlySet<number>>(
    () => new Set(),
  )
  if (!fields.length) return null
  return (
    <Section title={t("popup.detail.customFields")}>
      {fields.map((field, index) => (
        <CustomFieldRow
          // biome-ignore lint/suspicious/noArrayIndexKey: field names may repeat; their position is their identity.
          key={index}
          field={field}
          shown={shownFields.has(index)}
          onToggle={() => setShownFields((shown) => toggled(shown, index))}
        />
      ))}
    </Section>
  )
}

/** Only live Bitwarden items offer shortcuts into the active list. */
export const BrowseLocationContext = createContext<
  ((filter: Partial<GroupFilter>) => void) | null
>(null)

function LocationLink({
  name,
  filter,
}: {
  name: string
  filter?: Partial<GroupFilter>
}) {
  const browse = useContext(BrowseLocationContext)
  if (!browse || !filter) return <span className="min-w-0">{name}</span>
  return (
    <button
      type="button"
      onClick={() => browse(filter)}
      className="-my-1 flex min-h-7 min-w-0 max-w-full items-center gap-1 rounded-md text-right font-medium outline-none hover:text-brand-ink focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="min-w-0">{name}</span>
      <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
    </button>
  )
}

/** The vault and dates, with rows of the item's kind before and after them. */
export function ItemInfoSection({
  vault,
  location,
  modified,
  created,
  leading,
  children,
}: {
  vault: VaultInfo
  location?: ItemLocation
  modified?: number
  created?: number
  leading?: ReactNode
  children?: ReactNode
}) {
  return (
    <Section title={t("popup.detail.info")} hideTitle>
      {leading}
      <InfoRow label={t("popup.detail.vault")}>
        {/* Anchor the icon to the first inline fragment, even when the email itself wraps. */}
        <span className="min-w-0 pl-5 text-balance">
          <span className="relative">
            <BrandIcon
              kind={vault.kind}
              className="absolute top-[0.125em] -left-5 size-3.5"
            />
            {vaultLabel(vault)}
          </span>
        </span>
      </InfoRow>
      {location?.folder && (
        <InfoRow label={t("popup.add.folder")}>
          <LocationLink
            name={location.folder}
            filter={
              location.folderId ? { folder: location.folderId } : undefined
            }
          />
        </InfoRow>
      )}
      {location?.organization && (
        <InfoRow label={t("popup.detail.organization")}>
          <LocationLink
            name={location.organization}
            filter={
              location.organizationId
                ? { owner: location.organizationId }
                : undefined
            }
          />
        </InfoRow>
      )}
      {location && location.collections.length > 0 && (
        <InfoRow label={t("popup.add.collections")}>
          <span className="flex min-w-0 flex-col items-end gap-3">
            {location.collections.map(({ id, name }) => (
              <LocationLink
                key={id}
                name={name}
                filter={
                  location.organizationId
                    ? { owner: location.organizationId, collection: id }
                    : undefined
                }
              />
            ))}
          </span>
        </InfoRow>
      )}
      {(modified !== undefined || created !== undefined) && (
        <div className="mt-2 border-t border-border/70 pt-2 text-muted-foreground">
          {modified !== undefined && (
            <InfoRow label={t("popup.detail.modified")}>
              {formatDate(modified)}
            </InfoRow>
          )}
          {created !== undefined && (
            <InfoRow label={t("popup.detail.created")}>
              {formatDate(created)}
            </InfoRow>
          )}
        </div>
      )}
      {children}
    </Section>
  )
}

/** Keep recovery actions visible on archived and trashed items. */
export function ItemLifecycleActions({
  vaultId,
  itemId,
  name,
  trashed,
  archived,
  onDone,
}: {
  vaultId: string
  itemId: string
  name: string
  trashed?: TrashInfo
  archived?: ArchiveInfo
  onDone: () => void
}) {
  if (trashed) {
    return (
      <TrashActions
        vaultId={vaultId}
        itemId={itemId}
        name={name}
        editable={trashed.editable}
        onDone={onDone}
      />
    )
  }
  if (archived) {
    return (
      <ArchiveActions
        vaultId={vaultId}
        itemId={itemId}
        name={name}
        editable={archived.editable}
        onDone={onDone}
      />
    )
  }
  return null
}

/** Fallback shown when a trashed item's details could not be loaded (e.g. older background). */
export function TrashedFallbackSection({
  vault,
  itemId,
  name,
  trashed,
  onDone,
}: {
  vault: VaultInfo
  itemId: string
  name: string
  trashed: TrashInfo
  onDone: () => void
}) {
  return (
    <div className="flex flex-col gap-3">
      <ItemInfoSection vault={vault}>
        {trashed.deletedAt !== undefined && (
          <InfoRow label={t("popup.detail.deleted")}>
            {formatDate(trashed.deletedAt)}
          </InfoRow>
        )}
      </ItemInfoSection>
      <TrashActions
        vaultId={vault.id}
        itemId={itemId}
        name={name}
        editable={trashed.editable}
        onDone={onDone}
      />
    </div>
  )
}
