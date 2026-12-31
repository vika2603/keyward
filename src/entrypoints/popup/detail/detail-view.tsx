import { ExternalLinkIcon, KeyRoundIcon, Trash2Icon } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { callBackground } from "@/background/api"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { errorCodeOf } from "@/components/keyward/errors"
import { formatDate } from "@/components/keyward/format"
import {
  notify,
  notifyError,
  requestOrNotify,
} from "@/components/keyward/notify"
import { SiteIcon } from "@/components/keyward/site-icon"
import { confirmsWithSystem } from "@/components/keyward/vault-traits"
import { Button } from "@/components/ui/button"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { t } from "@/lib/i18n"
import { onCodeChange } from "@/lib/popup-session"
import type {
  LoginSummary,
  PasskeySummary,
  VaultInfo,
} from "@/lib/providers/types"
import { onPanelPageChange } from "../surface"
import type { ArchiveInfo, TrashInfo } from "../views"
import { DetailRow, IconButton, MaskText, Section } from "./detail-parts"
import {
  AttachmentsSection,
  CustomFieldsSection,
  ItemDetail,
  ItemLifecycleActions,
  TrashedFallbackSection,
} from "./item-detail"
import {
  CredentialRows,
  CredentialsSection,
  LoginInfoSection,
  NotesSection,
  UsernameRow,
  WebsitesSection,
} from "./login-sections"
import { LoginShortcuts } from "./login-shortcuts"
import { CodeText } from "./one-time-code-field"

/**
 * The login's passkeys, each removed once the user confirms it in a dialog. Once a passkey is gone,
 * the focus moves to the next one's Remove passkey, else the view's title.
 */
function PasskeysSection(props: {
  passkeys: readonly PasskeySummary[] | undefined
  editable: boolean
  /** True once the passkey is gone; false when the request failed and its toast shows. */
  onRemove: (credentialId: string) => Promise<boolean>
}) {
  const { passkeys } = props
  const [askingToRemove, setAskingToRemove] = useState(false)
  // Kept after the dialog closes, so that its text stays while it fades out.
  const [asked, setAsked] = useState<PasskeySummary | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const rows = useRef(new Map<string, HTMLDivElement>())
  /** The passkey whose row's button takes the focus once drawn; a new object each time. */
  const [focusedRow, setFocusedRow] = useState<{ credentialId: string } | null>(
    null,
  )
  useEffect(() => {
    if (!focusedRow) return
    rows.current.get(focusedRow.credentialId)?.querySelector("button")?.focus()
  }, [focusedRow])
  if (!passkeys?.length) return null
  const remove = async (credentialId: string) => {
    if (busyId) return
    setBusyId(credentialId)
    try {
      if (!(await props.onRemove(credentialId))) return
      const index = passkeys.findIndex(
        (passkey) => passkey.credentialId === credentialId,
      )
      const neighbor = passkeys[index + 1] ?? passkeys[index - 1]
      if (neighbor) setFocusedRow({ credentialId: neighbor.credentialId })
      else document.querySelector<HTMLElement>("h1")?.focus()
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
        return (
          <div
            key={passkey.credentialId}
            ref={(element) => {
              if (!element) return
              rows.current.set(passkey.credentialId, element)
              return () => {
                rows.current.delete(passkey.credentialId)
              }
            }}
            className="flex items-center gap-2.5 py-2"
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
            {props.editable && (
              <IconButton
                label={t("popup.detail.removePasskey")}
                busy={busyId === passkey.credentialId}
                disabled={busyId !== null}
                onClick={() => {
                  setAsked(passkey)
                  setAskingToRemove(true)
                }}
              >
                <Trash2Icon />
              </IconButton>
            )}
          </div>
        )
      })}
      <ConfirmDialog
        open={askingToRemove}
        title={t("popup.detail.removePasskeyTitle", {
          site: asked?.rpId ?? "",
        })}
        description={t("popup.cannotUndo")}
        confirmLabel={t("popup.detail.confirmRemovePasskey")}
        onClose={() => setAskingToRemove(false)}
        onConfirm={() => {
          if (asked) void remove(asked.credentialId)
        }}
      />
    </Section>
  )
}

/** Keep fields stationary during the request, using only the selected row's summary. */
function PendingLogin({ login }: { login: LoginSummary }) {
  return (
    <CredentialRows username={login.username}>
      <DetailRow label={t("popup.detail.password")}>
        <MaskText />
      </DetailRow>
      {login.hasCode && (
        <DetailRow label={t("popup.detail.code")}>
          <CodeText />
        </DetailRow>
      )}
    </CredentialRows>
  )
}

/**
 * One login of the page: its username, password, one-time code, addresses, notes, custom fields and
 * history. The password and code are read only when asked for; Apple asks for Touch ID first.
 */
export function DetailView(props: {
  vault: VaultInfo
  login: LoginSummary
  trashed?: TrashInfo
  archived?: ArchiveInfo
  onBack: () => void
  /** Leaves the view once the login was changed, deleted or restored. */
  onDone: () => void
  onEdit: () => void
  onTransfer: () => void
  onPasswordHistory: () => void
  /** Opens the form that changes only the username and password, for vaults that allow no more. */
  onEditCredentials: () => void
  onOpenPasswords?: () => Promise<void>
}) {
  const { vault, login, trashed, archived, onDone, onOpenPasswords } = props
  const ids = useMemo(
    () => ({ vaultId: vault.id, loginId: login.id }),
    [vault.id, login.id],
  )
  const systemConfirms = confirmsWithSystem(vault)
  // Passwords may list several records under the same host and username.
  // Only the list summary is safe to show when the helper cannot distinguish them.
  const ambiguousListing = (error: unknown) =>
    vault.kind === "apple" && errorCodeOf(error) === "apple.passwordMismatch"
  const {
    data: details,
    error: loadError,
    reload,
    update: updateDetails,
  } = useBackgroundQuery("popup.details", ids, {
    // An older background does not read trashed items; the view still offers to restore or delete.
    onError: (error) => {
      if (ambiguousListing(error)) return
      if (!(trashed || archived) || errorCodeOf(error) !== "notFound")
        notifyError(error)
    },
  })

  useEffect(() => {
    if (vault.kind !== "apple") return
    return onCodeChange(() => {
      // Drop the old field and its cached value before asking about availability.
      updateDetails((current) => ({ ...current, hasCode: false }))
      reload()
    })
  }, [vault.kind, reload, updateDetails])

  /** True once the login is gone; false when the request failed and its error shows. */
  const remove = async () =>
    (await requestOrNotify(async () => {
      await callBackground("popup.removeLogin", ids)
      notify(t("popup.detail.deletedNotice", { name }), "success")
      onDone()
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
  const {
    data: pageLink,
    reload: reloadLink,
    pending: checkingLink,
  } = useBackgroundQuery("popup.pageLink", ids, {
    enabled: !trashed && !archived && details !== null,
  })
  useEffect(() => onPanelPageChange(reloadLink), [reloadLink])
  const linkToPage = (host: string) =>
    requestOrNotify(async () => {
      await callBackground("popup.linkToPage", { ...ids, pageHost: host })
      notify(t("popup.detail.linkedToPage", { host }), "success")
      onDone()
    })

  const summaryOnly = !details && ambiguousListing(loadError)
  const name = details?.name || login.title
  return (
    <ItemDetail
      icon={<SiteIcon host={login.host} text={name} />}
      title={t("popup.detail.title")}
      vault={vault}
      itemId={login.id}
      details={details}
      onFavoriteChange={(favorite) =>
        updateDetails((current) => ({ ...current, favorite }))
      }
      onBack={props.onBack}
      onDone={onDone}
      onEdit={details?.editable ? props.onEdit : props.onEditCredentials}
      name={name}
      onDelete={!trashed && !archived ? remove : undefined}
      onTransfer={canTransfer ? props.onTransfer : undefined}
    >
      {!details && !loadError && <PendingLogin login={login} />}
      {details && (
        <div className="flex flex-col gap-3">
          <CredentialsSection
            ids={ids}
            details={details}
            confirmsWithSystem={systemConfirms}
            onRepromptPassed={reload}
          />
          <WebsitesSection
            uris={details.uris}
            pageHost={checkingLink ? undefined : pageLink?.pageHost}
            onLinkToPage={(host) => void linkToPage(host)}
          />
          {!trashed && !archived && (
            <LoginShortcuts
              key={JSON.stringify(ids)}
              {...ids}
              host={login.host}
              passkey={!!(details.hasPasskey || details.passkeys?.length)}
            />
          )}
          <NotesSection notes={details.notes} />
          <CustomFieldsSection fields={details.customFields ?? []} />
          <AttachmentsSection files={details.attachments} />
          <PasskeysSection
            passkeys={details.passkeys}
            editable={details.editable && !trashed && !archived}
            onRemove={async (credentialId) =>
              (await requestOrNotify(async () => {
                await callBackground("popup.removePasskey", {
                  ...ids,
                  credentialId,
                })
                notify(t("popup.detail.passkeyRemoved"), "success")
                reload()
                return true
              })) === true
            }
          />
          <LoginInfoSection
            details={details}
            trashed={trashed}
            archived={archived}
            onPasswordHistory={props.onPasswordHistory}
          />
          <ItemLifecycleActions
            vaultId={vault.id}
            itemId={login.id}
            name={name}
            trashed={trashed}
            archived={archived}
            onDone={onDone}
          />
        </div>
      )}
      {summaryOnly && (
        <div className="flex flex-col gap-3">
          <UsernameRow username={login.username} />
          {login.host && <WebsitesSection uris={[login.host]} />}
        </div>
      )}
      {(details || summaryOnly) && onOpenPasswords && (
        <Button
          variant="outline"
          onClick={() => void requestOrNotify(onOpenPasswords)}
        >
          <ExternalLinkIcon data-icon="inline-start" />
          {t("popup.detail.openInPasswordsApp")}
        </Button>
      )}
      {!details && Boolean(loadError) && trashed && (
        <TrashedFallbackSection
          vault={vault}
          itemId={login.id}
          name={name}
          trashed={trashed}
          onDone={onDone}
        />
      )}
    </ItemDetail>
  )
}
