import { sharedActivity } from "@/lib/activity-details"
import {
  eventFields,
  knownMessage,
  LOG_EVENTS,
  LOG_LEVELS,
  logLevel,
  VAULT_STEPS,
} from "@/lib/activity-log"
import {
  ACTIVITY_FIELDS,
  type ActivityStats,
  type LogEntry,
} from "@/lib/diagnostics"
import type { Language } from "@/lib/i18n/language"
import { activityLine } from "./activity-lines"

// A diagnostic identifier can look just like a host or token. Only export names we recognize.
const operations = new Set([
  ...Object.keys(LOG_EVENTS),
  ...Object.keys(VAULT_STEPS),
  ...`
  apple.checkSetup apple.codeAccounts apple.openNewPasswordSheet apple.openPasswordsApp apple.pairInPopup
  apple.startPairing apple.state apple.submitCode bitwarden.accounts bitwarden.cancelSignIn
  bitwarden.masterPasswordLogins bitwarden.pairableMasterPasswordVaults
  bitwarden.passkeyUnlock bitwarden.passwordsAvailability bitwarden.passwordsLogins
  bitwarden.pendingSignIn bitwarden.renameAccount bitwarden.sendEmailCode bitwarden.signIn
  bitwarden.signInFromPasswords bitwarden.signInWithPasskey bitwarden.signInWithSecurityKey
  bitwarden.signOut bitwarden.submitSecondStep bitwarden.sync bitwarden.unlock
  bitwarden.unlockFromVault bitwarden.unlockWithPasskey config.changed content.closeMenu
  content.codeCandidate content.expectSubmission content.hasCodes content.init
  content.loginChoice content.openMenu content.setSidePanel content.movePanelButton panel.changed content.passkeyCancel content.passkeyCreate
  content.passkeyGet content.ready content.submitted generator.copy generator.forwardedEmail
  generator.forwardingStatus generator.host generator.record generator.shown history.clear
  history.copy history.list menu.close menu.connect menu.emailSettings menu.fill
  menu.fillSuggestion menu.focusField menu.newLogin menu.regenerateSuggestion
  menu.registration menu.rememberRule menu.resize menu.signPasskey menu.state menu.usePasskey
  menu.viewLogin options.appleProtocol options.appleSession options.batchTransfer
  options.cancelAppleProtocol options.clearLoginChoices options.rankLogins
  options.rememberRecent options.toolbarMode options.vaultFolders popup.addToCollection popup.allItems
  popup.answerHttpAuth popup.answerPasskeyCreate popup.answerPasskeyGet
  popup.answerTypedHttpAuth popup.archiveItem popup.changePassword popup.checkBreach
  popup.clearClipboard popup.clearSearch popup.cloneItem popup.codeSetup popup.compareSite popup.copyPassword
  popup.copyText popup.createFolder popup.declineHttpAuth popup.deleteFolder popup.details
  popup.editLogin popup.editNote popup.editable popup.editableNote popup.fallbackPasskey
  popup.folders popup.groups popup.httpAuth popup.linkToPage popup.lock popup.lockAll
  popup.loginHint popup.moveToFolder popup.note popup.noteTargets popup.oneTimeCode
  popup.pageLink popup.passReprompt popup.passkey popup.passwordHistory popup.pin
  popup.purgeItem popup.recent popup.removeFromCollection popup.removeLogin popup.removeNote
  popup.removePasskey popup.renameFolder popup.restoreItem popup.resume popup.revealPassword
  popup.saveLogin popup.saveNote popup.saveTargets popup.search popup.securityAudit
  popup.setFavorite popup.setUpCode popup.setUpLoginCode popup.state popup.syncAll
  popup.syncConflict popup.takeView popup.transferLogin popup.transferNote
  popup.transferNoteTargets popup.transferTargets popup.unarchiveItem popup.updatePassword
  prompt.close prompt.confirm prompt.focus prompt.folders prompt.never prompt.passkeyUnlock
  prompt.resize prompt.show prompt.state prompt.unlockAndSave welcome.openPopup
  fill fillsPassword fillCode fillRegistrationField fillNew newPasswordRules elementIdentifier
  setFieldRole fieldRoleSaved inspectField fillField cycleHint usePasskey resolvePasskey
  fieldInfo
  End Handshake SiteStatus GetLoginNamesForUrl GetPasswordForLoginName
  SetPasswordForLoginNameAndUrl PasswordsDisabled ReloginNeeded LaunchPasswordsApp Hello
  OneTimeCodeAvailable GetOneTimeCodes DidFillOneTimeCode DidCancelPINPairing
  identity.prelogin identity.legacyPrelogin identity.passkeyOptions identity.token
  identity.sendEmailCode vault.sync vault.revisionDate cipher.create cipher.createOrganization
  cipher.update cipher.delete cipher.details cipher.collections cipher.partial cipher.restore
  cipher.trash cipher.archive cipher.unarchive folder.create folder.update folder.delete
  write shortcut.fill vault.match vault.lookup vault.search Custom bitwarden.request password.range
  SimpleLogin Addy.io Fastmail DuckDuckGo ForwardEmail
  `
    .trim()
    .split(/\s+/),
  "Firefox Relay",
  "Fastmail · session",
])

const errors = new Set(
  `
  forbidden unsupported noResponse interrupted internal network alias.auth alias.rate
  alias.timeout alias.response invalidInput invalidSite locked notFound unknownLogin
  unknownVault ambiguousLogin notEditable noCode noPassword invalidCodeKey noSetup notWebPage fillDisabled
  linkIneffective insecureHttp pageChanged clipboard cancelled overlay.closed
  apple.unavailable apple.disabled apple.wrongCode apple.refused apple.protocol
  apple.unsupported apple.noPairing apple.notSaved apple.usernameUnchanged
  apple.saveUnconfirmed apple.emptyUsername apple.emptyPassword apple.unsupportedSite
  apple.passwordMismatch apple.ambiguousCode apple.query bitwarden.wrongPassword
  bitwarden.auth bitwarden.api bitwarden.signedOut bitwarden.noPendingSignIn bitwarden.method
  bitwarden.reprompt bitwarden.noData bitwarden.passkeyRejected bitwarden.passkeyNoEncryption
  bitwarden.securityKeyRejected bitwarden.noMasterPassword bitwarden.signInFailed
  timeout disconnected failed superseded invalidResponse http
`
    .trim()
    .split(/\s+/),
)

const sources = new Set([
  "popup",
  "options",
  "menu",
  "savePrompt",
  "connectPage",
  "welcomePage",
  "contentScript",
  "background",
  "toolbar",
  "helper",
  "apple",
  "bitwarden",
  "aliases",
  "breach",
])
const channels = new Set([
  "runtime",
  "match",
  "page",
  "apple",
  "http",
  "clipboard",
  "worker",
])
const statuses = new Set([
  "pending",
  "ok",
  "error",
  "cancelled",
  "event",
  "stopped",
])
const methods = new Set(["GET", "POST", "PUT", "DELETE"])
function stats(input?: ActivityStats) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return
  const result: Record<string, string | number | boolean> = {
    ...sharedActivity.project(input),
  }
  for (const key of ACTIVITY_FIELDS) {
    const value = input[key]
    if (
      typeof value === "boolean" ||
      (typeof value === "number" && Number.isFinite(value))
    )
      result[key] = value
  }
  return result
}

function finite(value?: number) {
  return Number.isFinite(value) ? value : undefined
}

interface ReportContext {
  total: number
  dropped: number
  memoryOnly: boolean
  paused: boolean
}

/** Rebuild each row for sharing. Site labels are local to this report and assigned in display order. */
export function prepareReport(
  entries: readonly LogEntry[],
  version: string,
  context?: ReportContext,
) {
  const sites = new Map<string, string>()
  const rows = entries.map((entry) => {
    const { host, startedAt } = entry
    const level = logLevel(entry)
    let site: string | undefined
    if (typeof host === "string" && host) {
      site = sites.get(host) ?? `site-${sites.size + 1}`
      sites.set(host, site)
    }
    return {
      id: finite(entry.id),
      level: LOG_LEVELS.includes(level) ? level : undefined,
      parentId: finite(entry.parentId),
      startedAt: Number.isFinite(startedAt)
        ? new Date(startedAt).toJSON()
        : undefined,
      durationMs: finite(entry.durationMs),
      channel: channels.has(entry.channel) ? entry.channel : undefined,
      source: sources.has(entry.source) ? entry.source : undefined,
      operation: operations.has(entry.operation) ? entry.operation : undefined,
      site,
      status: statuses.has(entry.status) ? entry.status : undefined,
      cmd: finite(entry.cmd),
      replyCmd: finite(entry.replyCmd),
      method:
        entry.method && methods.has(entry.method) ? entry.method : undefined,
      httpStatus: finite(entry.httpStatus),
      error: entry.error && errors.has(entry.error) ? entry.error : undefined,
      params: stats(
        knownMessage(entry.operation)
          ? eventFields(entry.operation, entry.params)
          : entry.params,
      ),
      result: stats(entry.result),
    }
  })
  // Chrome manifest versions are one to four numeric components.
  const safeVersion =
    typeof version === "string" && /^\d{1,5}(?:\.\d{1,5}){0,3}$/.test(version)
      ? version
      : "unknown"
  if (!context) return { version: safeVersion, entries: rows }
  const total =
    Number.isSafeInteger(context.total) && context.total >= rows.length
      ? context.total
      : rows.length
  return {
    version: safeVersion,
    context: {
      total,
      dropped:
        Number.isSafeInteger(context.dropped) && context.dropped >= 0
          ? context.dropped
          : 0,
      memoryOnly: context.memoryOnly === true,
      paused: context.paused === true,
      filtered: rows.length < total,
    },
    entries: rows,
  }
}

export function activityReport(
  entries: readonly LogEntry[],
  version: string,
  context?: ReportContext,
) {
  return JSON.stringify(prepareReport(entries, version, context), null, 2)
}

/** Reuse the report projection. Local search terms and account labels must never reach the clipboard. */
export function activityText(
  entries: readonly LogEntry[],
  version: string,
  language: Language,
) {
  return reportText(prepareReport(entries, version), language)
}

/** Format already redacted rows, preserving site labels across preview pages. */
export function reportText(
  report: ReturnType<typeof prepareReport>,
  language: Language,
) {
  return report.entries
    .map((row) => {
      const {
        id,
        operation,
        channel,
        source,
        status,
        startedAt,
        site,
        ...details
      } = row
      const safe: LogEntry = {
        ...details,
        id: id ?? 0,
        source: source ?? "unknown",
        channel: channel ?? "runtime",
        operation: operation ?? "unknown",
        status: status ?? "event",
        startedAt: startedAt ? Date.parse(startedAt) : 0,
        host: site,
      }
      return activityLine(safe, language)
    })
    .join("\n")
}
