import { ChevronRightIcon, ExternalLinkIcon, LinkIcon } from "lucide-react"
import { type ReactNode, useContext, useState } from "react"
import { BreakAfterDots } from "@/components/keyward/break-after-dots"
import { formatDate } from "@/components/keyward/format"
import { t } from "@/lib/i18n"
import type { LoginDetails } from "@/lib/providers/types"
import { isLoopbackHost, isWebUrl, parseUrl, withScheme } from "@/lib/site"
import { PanelSelection } from "../navigation-context"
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
import { ItemInfoSection } from "./item-detail"
import { OneTimeCodeField } from "./one-time-code-field"
import { PasswordField } from "./password-field"

/** An address that can be opened in a tab: one with a web scheme, or a bare host. */
function webUrl(uri: string): string | null {
  const address = uri.trim()
  const url = parseUrl(withScheme(address, "https"))
  if (!url || !isWebUrl(url.href) || url.username || url.password) return null
  if (!isWebUrl(address) && isLoopbackHost(url.hostname))
    return parseUrl(withScheme(address, "http"))?.href ?? null
  return url.href
}

export function UsernameRow({ username }: { username: string }) {
  return (
    <DetailRow
      label={t("popup.detail.username")}
      actions={
        username && (
          <CopyButton
            label={t("popup.copyUsername")}
            copy={() => copyText(username, false)}
          />
        )
      }
    >
      {username ? (
        <BreakAfterDots text={username} />
      ) : (
        <span className="text-muted-foreground">{t("common.noUsername")}</span>
      )}
    </DetailRow>
  )
}

export function CredentialRows({
  username,
  children,
}: {
  username: string
  children: ReactNode
}) {
  const split = useContext(PanelSelection) !== null
  return (
    <Section title={t("popup.detail.credentials")} hideTitle>
      <div
        className={
          split
            ? "divide-y divide-border/70 rounded-xl border bg-muted/25 px-4 py-1 @max-[380px]/detail:px-2.5 [&>div]:py-3"
            : undefined
        }
      >
        <UsernameRow username={username} />
        {children}
      </div>
    </Section>
  )
}

/**
 * A login's username, password and one-time code. An item that asks for the master password again
 * shows a form for it in place of the password and code.
 */
export function CredentialsSection({
  ids,
  details,
  confirmsWithSystem,
  onRepromptPassed,
}: {
  ids: { vaultId: string; loginId: string }
  details: LoginDetails
  confirmsWithSystem: boolean
  onRepromptPassed: () => void
}) {
  /** The password waits for Touch ID or the provider; the next code waits for it. */
  const [passwordPending, setPasswordPending] = useState(false)
  return (
    <CredentialRows username={details.username}>
      {details.secretsWithheld ? (
        <div className="border-t first:border-t-0">
          <RepromptForm
            vaultId={ids.vaultId}
            itemId={ids.loginId}
            hint={t("popup.detail.withheld")}
            onPassed={onRepromptPassed}
          />
        </div>
      ) : (
        <>
          <PasswordField
            ids={ids}
            confirmsWithSystem={confirmsWithSystem}
            onPendingChange={setPasswordPending}
          />
          {details.hasCode && (
            <OneTimeCodeField
              ids={ids}
              confirmsWithSystem={confirmsWithSystem}
              refreshPaused={passwordPending}
            />
          )}
        </>
      )}
    </CredentialRows>
  )
}

/** One of a login's addresses: opened in a tab when it is a web address, and copied. */
function WebsiteRow({ uri }: { uri: string }) {
  const url = webUrl(uri)
  return (
    <DetailRow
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
}

/**
 * A login's addresses, with a button that adds the open page's site to them when `pageHost` names
 * one; nothing for a login without addresses.
 */
export function WebsitesSection({
  uris,
  pageHost,
  onLinkToPage,
}: {
  uris: readonly string[]
  pageHost?: string
  onLinkToPage?: (host: string) => void
}) {
  if (uris.length === 0) return null
  return (
    <Section title={t("popup.detail.websites")}>
      {uris.map((uri, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: addresses may repeat; their position is their identity.
        <WebsiteRow key={index} uri={uri} />
      ))}
      {pageHost && onLinkToPage && (
        <button
          type="button"
          onClick={() => onLinkToPage(pageHost)}
          className="flex min-h-10 w-full items-center gap-3 rounded-md py-2 text-left text-sm transition-colors outline-none hover:text-brand-ink focus-visible:bg-accent"
        >
          <LinkIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">
            {t("popup.detail.useOnPage", { host: pageHost })}
          </span>
        </button>
      )}
    </Section>
  )
}

/** A login's notes, copied as a secret; nothing for a login without notes. */
export function NotesSection({ notes }: { notes: string | undefined }) {
  if (!notes) return null
  return (
    <Section title={t("popup.detail.notes")}>
      <DetailRow
        actions={
          <CopyButton
            label={t("popup.detail.copyNotes")}
            copy={() => copyText(notes, true)}
          />
        }
      >
        <span className="whitespace-pre-wrap">{notes}</span>
      </DetailRow>
    </Section>
  )
}

/**
 * A login's location and dates, whether it keeps a passkey the list above does not show, and the
 * entry to its earlier passwords.
 */
export function LoginInfoSection({
  details,
  trashed,
  archived,
  onPasswordHistory,
}: {
  details: LoginDetails
  trashed?: TrashInfo
  archived?: ArchiveInfo
  onPasswordHistory: () => void
}) {
  const pastPasswordCount = details.pastPasswordCount ?? 0
  const unlistedPasskey = details.hasPasskey && !details.passkeys?.length
  return (
    <ItemInfoSection
      location={details.location}
      modified={details.modified}
      created={details.created}
      leading={
        unlistedPasskey && (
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
          className="flex min-h-10 w-full items-center gap-3 rounded-md py-2 text-left text-sm transition-colors outline-none hover:text-brand-ink focus-visible:bg-accent"
        >
          <span className="flex-1">{t("popup.detail.passwordHistory")}</span>
          <span className="text-muted-foreground tabular-nums">
            {pastPasswordCount}
          </span>
          <ChevronRightIcon className="size-4 text-muted-foreground" />
        </button>
      )}
    </ItemInfoSection>
  )
}
