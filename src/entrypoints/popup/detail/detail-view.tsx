import {
  ChevronRightIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  LinkIcon,
  Trash2Icon,
} from "lucide-react"
import { useMemo, useState } from "react"
import { callBackground } from "@/background/api"
import { BreakAfterDots } from "@/components/keyward/break-after-dots"
import { errorCodeOf } from "@/components/keyward/errors"
import { formatDate } from "@/components/keyward/format"
import { FADE_IN } from "@/components/keyward/loading"
import {
  notify,
  notifyError,
  requestOrNotify,
} from "@/components/keyward/notify"
import { SiteIcon } from "@/components/keyward/site-icon"
import { confirmsWithSystem } from "@/components/keyward/vault-traits"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { t } from "@/lib/i18n"
import type {
  LoginSummary,
  PasskeySummary,
  VaultInfo,
} from "@/lib/providers/types"
import { cn } from "@/lib/utils"
import { closeIfPopup } from "../pop-out"
import type { ArchiveInfo, TrashInfo } from "../views"
import {
  CopyButton,
  copyText,
  DetailRow,
  IconButton,
  InfoRow,
  RepromptForm,
  Section,
} from "./detail-parts"
import {
  CustomFieldsSection,
  cloneVaultItem,
  ItemDetailHeader,
  ItemInfoSection,
  ItemLifecycleActions,
  ItemTitle,
  TrashedFallbackSection,
} from "./item-detail"
import { OneTimeCodeField } from "./one-time-code-field"
import { PasswordField } from "./password-field"

/** An address that can be opened in a tab: one with a web scheme, or a bare host. */
function webUrl(uri: string): string | null {
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(uri) ? uri : `https://${uri}`
  try {
    const url = new URL(candidate)
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : null
  } catch {
    return null
  }
}

function PasskeysSection({
  passkeys,
  editable,
  onRemove,
}: {
  passkeys: readonly PasskeySummary[]
  editable: boolean
  onRemove: (credentialId: string) => Promise<void>
}) {
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  if (!passkeys.length) return null

  const remove = async (credentialId: string) => {
    setBusyId(credentialId)
    try {
      await onRemove(credentialId)
      setConfirmingId(null)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Section title={t("popup.detail.passkeysTitle")}>
      {passkeys.map((passkey) => {
        const createdMs = Date.parse(passkey.creationDate)
        const subtitle = [
          passkey.userName,
          Number.isFinite(createdMs) ? formatDate(createdMs) : "",
        ]
          .filter(Boolean)
          .join(" · ")
        const confirming = confirmingId === passkey.credentialId
        const busy = busyId === passkey.credentialId
        return (
          <div
            key={passkey.credentialId}
            className="flex items-center gap-2.5 border-t px-3 py-2 first:border-t-0"
          >
            <KeyRoundIcon className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{passkey.rpId}</div>
              {subtitle && (
                <div className="truncate text-xs text-muted-foreground">
                  {subtitle}
                </div>
              )}
            </div>
            {editable &&
              (confirming ? (
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="destructive"
                    disabled={busy}
                    onClick={() => void remove(passkey.credentialId)}
                  >
                    {t("popup.detail.confirmRemovePasskey")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setConfirmingId(null)}
                  >
                    {t("popup.edit.cancel")}
                  </Button>
                </div>
              ) : (
                <IconButton
                  label={t("popup.detail.removePasskey")}
                  disabled={busy}
                  onClick={() => setConfirmingId(passkey.credentialId)}
                >
                  <Trash2Icon />
                </IconButton>
              ))}
          </div>
        )
      })}
    </Section>
  )
}

/** The credentials card's shape, shown until the login's details arrive. */
function DetailSkeleton() {
  return (
    <div role="status" className="flex flex-col gap-1.5">
      <span className="sr-only">{t("common.loading")}</span>
      <Skeleton className="mx-1 h-3 w-16" />
      <div className="overflow-hidden rounded-xl border border-border/80 bg-card shadow-2xs">
        {["w-40", "w-28"].map((width) => (
          <div
            key={width}
            className="flex min-h-12 flex-col justify-center gap-1.5 border-t px-3 py-2 first:border-t-0"
          >
            <Skeleton className="h-3 w-12" />
            <Skeleton className={cn("h-3.5", width)} />
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * One login of the page: its username, password, one-time code, addresses, notes, custom fields and
 * history. The password and code are read only when asked for; Apple asks for Touch ID first.
 */
export function DetailView({
  vault,
  login,
  trashed,
  archived,
  onBack,
  onEdit,
  onTransfer,
  onPasswordHistory,
  onEditCredentials,
}: {
  vault: VaultInfo
  login: LoginSummary
  trashed?: TrashInfo
  archived?: ArchiveInfo
  /** Also where the view goes once the login was deleted or restored. */
  onBack: () => void
  onEdit: () => void
  onTransfer: () => void
  onPasswordHistory: () => void
  /** Opens the form that changes only the username and password, for vaults that allow no more. */
  onEditCredentials: () => void
}) {
  const ids = useMemo(
    () => ({ vaultId: vault.id, loginId: login.id }),
    [vault.id, login.id],
  )
  const apple = vault.kind === "apple"
  const systemConfirms = confirmsWithSystem(vault)
  const {
    data: details,
    error: loadError,
    reload,
    update: updateDetails,
  } = useBackgroundQuery("popup.details", ids, {
    // An older background does not read trashed items; the view still offers to restore or delete.
    onError: (error) => {
      if (!(trashed || archived) || errorCodeOf(error) !== "notFound")
        notifyError(error)
    },
  })
  /** The password waits for Touch ID or the provider; the next code waits for it. */
  const [passwordPending, setPasswordPending] = useState(false)

  /** True once the login is gone; false when the request failed and its error shows. */
  const remove = async () =>
    (await requestOrNotify(async () => {
      await callBackground("popup.removeLogin", ids)
      notify(t("popup.detail.deletedNotice", { name }))
      onBack()
      return true
    })) === true

  const { data: transferInfo } = useBackgroundQuery(
    "popup.transferTargets",
    ids,
    {
      enabled:
        !trashed && !archived && details !== null && !details.secretsWithheld,
    },
  )
  const canTransfer = (transferInfo?.targets.length ?? 0) > 0

  // An older background without the request leaves the login as it is, with no message.
  const { data: pageLink } = useBackgroundQuery("popup.pageLink", ids, {
    enabled: !trashed && !archived && details !== null,
  })
  const linkToPage = (host: string) =>
    requestOrNotify(async () => {
      await callBackground("popup.linkToPage", ids)
      notify(t("popup.detail.linkedToPage", { host }))
      onBack()
    })

  const name = details?.name || login.title
  const pastPasswordCount = details?.pastPasswordCount ?? 0
  const clone = () => cloneVaultItem(vault.id, login.id, name, onBack)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ItemDetailHeader
        title={t("popup.detail.title")}
        vaultId={vault.id}
        itemId={login.id}
        details={details}
        onFavoriteChange={(favorite) =>
          updateDetails((current) => ({ ...current, favorite }))
        }
        onBack={onBack}
        onEdit={details?.editable ? onEdit : onEditCredentials}
        onClone={!trashed && !archived ? clone : undefined}
        onTransfer={canTransfer ? onTransfer : undefined}
      />
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-canvas p-3">
        <ItemTitle
          icon={
            <SiteIcon
              host={login.host}
              text={name}
              className="size-10 rounded-lg text-sm"
            />
          }
          name={name}
        />
        {!details && !loadError && <DetailSkeleton />}
        {details && (
          <div className={cn("flex flex-col gap-3", FADE_IN)}>
            <Section title={t("popup.detail.credentials")}>
              <DetailRow
                label={t("popup.detail.username")}
                actions={
                  details.username && (
                    <CopyButton
                      label={t("popup.copyUsername")}
                      copy={() => copyText(details.username, false)}
                    />
                  )
                }
              >
                {details.username ? (
                  <BreakAfterDots text={details.username} />
                ) : (
                  <span className="text-muted-foreground">
                    {t("common.noUsername")}
                  </span>
                )}
              </DetailRow>
              {details.secretsWithheld ? (
                <div className="border-t first:border-t-0">
                  <RepromptForm
                    vaultId={vault.id}
                    itemId={login.id}
                    hint={t("popup.detail.withheld")}
                    onPassed={reload}
                  />
                </div>
              ) : (
                <>
                  <PasswordField
                    ids={ids}
                    confirmsWithSystem={systemConfirms}
                    onPendingChange={setPasswordPending}
                  />
                  {details.hasCode && (
                    <OneTimeCodeField
                      ids={ids}
                      confirmsWithSystem={systemConfirms}
                      refreshPaused={passwordPending}
                    />
                  )}
                </>
              )}
            </Section>
            {details.uris.length > 0 && (
              <Section title={t("popup.detail.websites")}>
                {details.uris.map((uri, index) => {
                  const url = webUrl(uri)
                  return (
                    <DetailRow
                      // biome-ignore lint/suspicious/noArrayIndexKey: addresses may repeat; their position is their identity.
                      key={index}
                      actions={
                        <>
                          {url && (
                            <IconButton
                              label={t("popup.detail.openWebsite")}
                              onClick={() => {
                                void browser.tabs.create({ url })
                                closeIfPopup()
                              }}
                            >
                              <ExternalLinkIcon />
                            </IconButton>
                          )}
                          <CopyButton
                            label={t("popup.detail.copyWebsite")}
                            copy={() => copyText(uri, false)}
                          />
                        </>
                      }
                    >
                      {uri}
                    </DetailRow>
                  )
                })}
                {pageLink && (
                  <button
                    type="button"
                    onClick={() => void linkToPage(pageLink.pageHost)}
                    className="flex min-h-10 w-full items-center gap-3 border-t px-3 py-2 text-left text-sm transition-colors outline-none first:border-t-0 hover:bg-muted focus-visible:bg-muted"
                  >
                    <LinkIcon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">
                      {t("popup.detail.useOnPage", { host: pageLink.pageHost })}
                    </span>
                  </button>
                )}
              </Section>
            )}
            {details.notes && (
              <Section title={t("popup.detail.notes")}>
                <DetailRow
                  actions={
                    <CopyButton
                      label={t("popup.detail.copyNotes")}
                      copy={() => copyText(details.notes ?? "", true)}
                    />
                  }
                >
                  <span className="whitespace-pre-wrap">{details.notes}</span>
                </DetailRow>
              </Section>
            )}
            <CustomFieldsSection fields={details.customFields ?? []} />
            {details.passkeys && details.passkeys.length > 0 && (
              <PasskeysSection
                passkeys={details.passkeys}
                editable={details.editable && !trashed && !archived}
                onRemove={async (credentialId) => {
                  await requestOrNotify(async () => {
                    await callBackground("popup.removePasskey", {
                      ...ids,
                      credentialId,
                    })
                    notify(t("popup.detail.passkeyRemoved"))
                    reload()
                  })
                }}
              />
            )}
            <ItemInfoSection
              vault={vault}
              modified={details.modified}
              created={details.created}
              leading={
                details.hasPasskey &&
                !details.passkeys?.length && (
                  <InfoRow label={t("popup.detail.passkey")}>
                    {t("popup.detail.passkeySaved")}
                  </InfoRow>
                )
              }
            >
              {details.passwordModified !== undefined && (
                <InfoRow label={t("popup.detail.passwordModified")}>
                  {formatDate(details.passwordModified)}
                </InfoRow>
              )}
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
              {pastPasswordCount > 0 && (
                <button
                  type="button"
                  onClick={onPasswordHistory}
                  className="flex min-h-10 w-full items-center gap-3 border-t px-3 py-2 text-left text-sm transition-colors outline-none first:border-t-0 hover:bg-muted focus-visible:bg-muted"
                >
                  <span className="flex-1">
                    {t("popup.detail.passwordHistory")}
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    {pastPasswordCount}
                  </span>
                  <ChevronRightIcon className="size-4 text-muted-foreground" />
                </button>
              )}
            </ItemInfoSection>
            {apple && (
              <Button
                variant="outline"
                onClick={() =>
                  void requestOrNotify(() =>
                    callBackground("apple.openPasswordsApp", {
                      site: login.host,
                    }),
                  )
                }
              >
                <ExternalLinkIcon />
                {t("popup.detail.openInPasswordsApp")}
              </Button>
            )}
            <ItemLifecycleActions
              vaultId={vault.id}
              itemId={login.id}
              name={name}
              editable={details.editable}
              trashed={trashed}
              archived={archived}
              deleteHint={t("popup.detail.deleteHint")}
              onDelete={remove}
              onDone={onBack}
            />
          </div>
        )}
        {!details && Boolean(loadError) && trashed && (
          <TrashedFallbackSection
            vault={vault}
            itemId={login.id}
            name={name}
            trashed={trashed}
            onDone={onBack}
          />
        )}
      </div>
    </div>
  )
}
