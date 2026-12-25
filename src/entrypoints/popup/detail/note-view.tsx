import { useMemo } from "react"
import { callBackground } from "@/background/api"
import { errorCodeOf } from "@/components/keyward/errors"
import { formatDate } from "@/components/keyward/format"
import { NoteIcon } from "@/components/keyward/note-icon"
import {
  notify,
  notifyError,
  requestOrNotify,
} from "@/components/keyward/notify"
import { Skeleton } from "@/components/ui/skeleton"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { t } from "@/lib/i18n"
import type { NoteSummary, VaultInfo } from "@/lib/providers/types"
import { recordDetails } from "../record-fields"
import type { ArchiveInfo, TrashInfo } from "../views"
import {
  CopyButton,
  copyText,
  DetailRow,
  InfoRow,
  RepromptForm,
  Section,
} from "./detail-parts"
import {
  AttachmentsSection,
  CustomFieldsSection,
  ItemDetailHeader,
  ItemInfoSection,
  ItemLifecycleActions,
  ItemTitle,
  TrashedFallbackSection,
} from "./item-detail"

/** One secure note: its text, custom fields and dates. */
export function NoteView({
  vault,
  note,
  trashed,
  archived,
  onBack,
  onDone,
  onEdit,
  onTransfer,
}: {
  vault: VaultInfo
  note: NoteSummary
  trashed?: TrashInfo
  archived?: ArchiveInfo
  onBack: () => void
  /** Leaves the view once the note was changed, deleted or restored. */
  onDone: () => void
  onEdit: () => void
  onTransfer: () => void
}) {
  const ids = useMemo(
    () => ({ vaultId: vault.id, noteId: note.id }),
    [vault.id, note.id],
  )
  const {
    data: details,
    error: loadError,
    reload,
    update: updateDetails,
  } = useBackgroundQuery("popup.note", ids, {
    onError: (error) => {
      if (!(trashed || archived) || errorCodeOf(error) !== "notFound")
        notifyError(error)
    },
  })

  /** True once the note is gone; false when the request failed and its error shows. */
  const remove = async () =>
    (await requestOrNotify(async () => {
      await callBackground("popup.removeNote", ids)
      notify(t("popup.detail.deletedNotice", { name }), "success")
      onDone()
      return true
    })) === true

  const { data: transferInfo } = useBackgroundQuery(
    "popup.transferNoteTargets",
    ids,
    {
      enabled: !trashed && !archived && details !== null && !details.withheld,
    },
  )
  const canTransfer = (transferInfo?.targets.length ?? 0) > 0

  const name = details?.name || note.name
  const text = details?.text ?? ""
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ItemDetailHeader
        title={
          note.recordKind
            ? t(`popup.record.${note.recordKind}`)
            : t("popup.note.title")
        }
        vaultId={vault.id}
        itemId={note.id}
        details={details}
        onFavoriteChange={(favorite) =>
          updateDetails((current) => ({ ...current, favorite }))
        }
        onBack={onBack}
        onDone={onDone}
        onEdit={onEdit}
        name={name}
        onDelete={!trashed && !archived ? remove : undefined}
        onTransfer={canTransfer ? onTransfer : undefined}
      />
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4">
        <ItemTitle
          icon={<NoteIcon kind={note.recordKind} />}
          name={name}
          vault={vault}
        />
        {!details && !loadError && (
          <div role="status" className="flex flex-col gap-1.5">
            <span className="sr-only">{t("common.loading")}</span>
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-20 w-full rounded-xl" />
          </div>
        )}
        {details && (
          <div className="flex flex-col gap-3">
            {details.restricted && (
              <p className="text-sm text-muted-foreground">
                {t("popup.record.restricted")}
              </p>
            )}
            {details.withheld && !details.restricted && (
              <Section>
                <RepromptForm
                  vaultId={vault.id}
                  itemId={note.id}
                  hint={t("popup.detail.withheld")}
                  onPassed={reload}
                />
              </Section>
            )}
            {details.record && (
              <CustomFieldsSection
                fields={recordDetails(details.record)}
                title={t(`popup.record.${details.record.kind}`)}
              />
            )}
            {text && (
              <Section title={t("popup.note.content")} hideTitle>
                <DetailRow
                  actions={
                    <CopyButton
                      label={t("popup.note.copy")}
                      copy={() => copyText(text, true)}
                    />
                  }
                >
                  <span className="leading-relaxed whitespace-pre-wrap">
                    {text}
                  </span>
                </DetailRow>
              </Section>
            )}
            <CustomFieldsSection fields={details.customFields ?? []} />
            <AttachmentsSection files={details.attachments} />
            <ItemInfoSection
              location={details.location}
              modified={details.modified}
              created={details.created}
            >
              {trashed?.deletedAt !== undefined && (
                <InfoRow label={t("popup.detail.deleted")}>
                  {formatDate(trashed.deletedAt)}
                </InfoRow>
              )}
              {archived?.archivedAt !== undefined && (
                <InfoRow label={t("popup.detail.archived")}>
                  {formatDate(archived.archivedAt)}
                </InfoRow>
              )}
            </ItemInfoSection>
            <ItemLifecycleActions
              vaultId={vault.id}
              itemId={note.id}
              name={name}
              trashed={trashed}
              archived={archived}
              onDone={onDone}
            />
          </div>
        )}
        {!details && Boolean(loadError) && trashed && (
          <TrashedFallbackSection
            vault={vault}
            itemId={note.id}
            name={name}
            trashed={trashed}
            onDone={onDone}
          />
        )}
      </div>
    </div>
  )
}
