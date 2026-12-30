import { ChevronRightIcon, PaperclipIcon, PencilIcon } from "lucide-react"
import { Children, type ReactNode, useContext, useState } from "react"
import { BrandIcon, vaultLabel } from "@/components/keyward/brand-icon"
import { formatDate } from "@/components/keyward/format"
import { t } from "@/lib/i18n"
import type {
  CustomField,
  ItemLocation,
  VaultInfo,
} from "@/lib/providers/types"
import { cn } from "@/lib/utils"
import { BackHeader } from "../header"
import type { GroupFilter } from "../main/group-filter"
import { BrowseLocationContext, PanelSelection } from "../navigation-context"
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
 * Keep the item identity beside its actions in a wide panel. In a popup, the title scrolls with the fields.
 */
export function ItemDetail({
  children,
  icon,
  title,
  vault,
  itemId,
  details,
  onFavoriteChange,
  onBack,
  onDone,
  onEdit,
  name,
  onDelete,
  onTransfer,
}: {
  children: ReactNode
  icon: ReactNode
  title: string
  vault: VaultInfo
  itemId: string
  details: {
    favorite?: boolean
    editable: boolean
    canUpdatePassword?: boolean
  } | null
  onFavoriteChange: (favorite: boolean) => void
  onBack: () => void
  /** Leaves the view once the item was cloned, archived or deleted. */
  onDone: () => void
  onEdit: () => void
  name: string
  onDelete?: () => Promise<boolean>
  onTransfer?: () => void
}) {
  const split = useContext(PanelSelection) !== null
  const identity = (
    <div
      className={cn(
        "flex min-w-0 items-start gap-3",
        split &&
          "flex-1 items-center gap-3.5 @max-[380px]/detail:gap-2 @max-[380px]/detail:[&>span]:size-9 [&>span]:size-12 [&>span]:rounded-xl [&>span]:bg-muted [&>span]:text-lg",
      )}
    >
      {icon}
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <h2
          className={cn(
            "text-lg leading-6 font-semibold",
            split &&
              "truncate text-xl tracking-tight @max-[380px]/detail:text-lg",
          )}
          title={name}
        >
          {name}
        </h2>
        <div className="mt-1 flex items-start gap-1.5 text-xs text-muted-foreground">
          <span className="sr-only">{t("popup.detail.vault")}</span>
          <BrandIcon kind={vault.kind} className="mt-px size-3.5" />
          <span
            className={split ? "truncate" : "min-w-0 text-balance"}
            title={vaultLabel(vault)}
          >
            {vaultLabel(vault)}
          </span>
        </div>
      </div>
    </div>
  )
  const actions = (
    <>
      {details?.favorite !== undefined && (
        <FavoriteButton
          vaultId={vault.id}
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
        vaultId={vault.id}
        itemId={itemId}
        name={name}
        onDone={onDone}
        onTransfer={onTransfer}
        onDelete={details?.editable ? onDelete : undefined}
      />
    </>
  )
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {split ? (
        <div className="flex shrink-0 items-center gap-1 px-6 pb-2 @max-[380px]/detail:px-4">
          <h1 className="sr-only">{title}</h1>
          {identity}
          {actions}
        </div>
      ) : (
        <BackHeader focusTitle title={title} onBack={onBack}>
          {actions}
        </BackHeader>
      )}
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4",
          split && "gap-4 px-6 pb-6 @max-[380px]/detail:px-4",
        )}
      >
        {!split && identity}
        {children}
      </div>
    </div>
  )
}

/** The item's custom fields, each hidden one masked until it is shown. */
export function CustomFieldsSection({
  fields,
  title,
}: {
  fields: CustomField[]
  title?: string
}) {
  /** Indexes of the hidden fields the user revealed. */
  const [shownFields, setShownFields] = useState<ReadonlySet<number>>(
    () => new Set(),
  )
  if (!fields.length) return null
  return (
    <Section title={title ?? t("popup.detail.customFields")}>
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

/** Location and dates, with rows of the item's kind before and after them. */
export function ItemInfoSection({
  location,
  modified,
  created,
  leading,
  children,
}: {
  location?: ItemLocation
  modified?: number
  created?: number
  leading?: ReactNode
  children?: ReactNode
}) {
  const hasLocation = Boolean(
    location?.folder || location?.organization || location?.collections.length,
  )
  const hasDates = modified !== undefined || created !== undefined
  if (
    !leading &&
    !hasLocation &&
    !hasDates &&
    !Children.toArray(children).length
  )
    return null
  return (
    <Section title={t("popup.detail.info")} hideTitle>
      {leading}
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
      {hasDates && (
        <div
          className={cn(
            "text-muted-foreground",
            (hasLocation || Boolean(leading)) &&
              "mt-2 border-t border-border/70 pt-2",
          )}
        >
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
      <ItemInfoSection>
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

export function AttachmentsSection({ files }: { files?: string[] }) {
  if (!files?.length) return null
  return (
    <Section title={t("popup.detail.attachments")}>
      <ul className="mt-1 space-y-1 text-sm">
        {files.map((name, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: attachment names can repeat and rows have no state.
          <li key={index} className="flex items-start gap-2">
            <PaperclipIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <bdi className="min-w-0 [overflow-wrap:anywhere]">
              {name || t("popup.detail.unnamedAttachment")}
            </bdi>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-muted-foreground">
        {t("popup.detail.attachmentHint")}
      </p>
    </Section>
  )
}
