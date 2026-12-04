import { ExternalLinkIcon, KeyRoundIcon, Trash2Icon } from "lucide-react"
import { useMemo, useState } from "react"
import { callBackground } from "@/background/api"
import { BusyButton } from "@/components/keyward/busy-button"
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
import type { ArchiveInfo, TrashInfo } from "../views"
import { IconButton, Section } from "./detail-parts"
import {
  CustomFieldsSection,
  cloneVaultItem,
  ItemDetailHeader,
  ItemLifecycleActions,
  ItemTitle,
  TrashedFallbackSection,
} from "./item-detail"
import {
  CredentialsSection,
  LoginInfoSection,
  NotesSection,
  WebsitesSection,
} from "./login-sections"

function PasskeysSection({
  passkeys,
  editable,
  onRemove,
}: {
  passkeys: readonly PasskeySummary[] | undefined
  editable: boolean
  onRemove: (credentialId: string) => Promise<void>
}) {
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  if (!passkeys?.length) return null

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
                  <BusyButton
                    type="button"
                    size="xs"
                    variant="destructive"
                    busy={busy}
                    onClick={() => void remove(passkey.credentialId)}
                  >
                    {t("popup.detail.confirmRemovePasskey")}
                  </BusyButton>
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

  /** True once the login is gone; false when the request failed and its error shows. */
  const remove = async () =>
    (await requestOrNotify(async () => {
      await callBackground("popup.removeLogin", ids)
      notify(t("popup.detail.deletedNotice", { name }), "success")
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
      notify(t("popup.detail.linkedToPage", { host }), "success")
      onBack()
    })

  const name = details?.name || login.title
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
            <CredentialsSection
              ids={ids}
              details={details}
              confirmsWithSystem={systemConfirms}
              onRepromptPassed={reload}
            />
            <WebsitesSection
              uris={details.uris}
              pageHost={pageLink?.pageHost}
              onLinkToPage={(host) => void linkToPage(host)}
            />
            <NotesSection notes={details.notes} />
            <CustomFieldsSection fields={details.customFields ?? []} />
            <PasskeysSection
              passkeys={details.passkeys}
              editable={details.editable && !trashed && !archived}
              onRemove={async (credentialId) => {
                await requestOrNotify(async () => {
                  await callBackground("popup.removePasskey", {
                    ...ids,
                    credentialId,
                  })
                  notify(t("popup.detail.passkeyRemoved"), "success")
                  reload()
                })
              }}
            />
            <LoginInfoSection
              vault={vault}
              details={details}
              trashed={trashed}
              archived={archived}
              onPasswordHistory={onPasswordHistory}
            />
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
