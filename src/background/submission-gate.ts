import { type ActivityContext, diagnostics } from "@/lib/diagnostics"
import { errorCode } from "@/lib/error-code"
import { siteDomainOf } from "@/lib/site"
import type { FieldInfo } from "./api"
import { frameUrl, sendToFrame } from "./page"
import type { SubmittedLoginInput } from "./save-prompt"

/** Flush a submission if no auth-relevant network request starts within this window. */
export const NO_REQUEST_TIMEOUT_MS = 1200
/** Wait briefly after a 2xx XHR so a fast redirect or follow-up error can still take over. */
export const SETTLE_AFTER_OK_MS = 250
/** Maximum time to wait for a PRG navigation or in-flight auth request to finish. */
export const NAV_MAX_WAIT_MS = 5000
/** How long a page that asks for the password again has to go on by itself, as by a script. */
export const REFUSAL_HOLD_MS = 1500
/** How long request and tab events are kept for a submission whose page is still being looked up. */
const RECENT_EVENTS_MS = 2000

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH"])

interface RequestDetails {
  tabId: number
  url: string
  method: string
  type: string
  statusCode?: number
  error?: string
}

interface PendingSubmission {
  trace?: ActivityContext
  tabId: number
  frameId: number
  page: URL
  site: string
  submitted: SubmittedLoginInput
  /** Whether the tab navigates, to another document or within the page's own. */
  awaitingComplete: boolean
  /** Whether it loads another document, whose content script says when it is ready. */
  loadsDocument: boolean
  /** Whether that document asks for the password again; only loading another one changes that. */
  refused: boolean
  timer: ReturnType<typeof setTimeout>
}

/** A request or tab event, kept to be applied to a submission registered after it arrived. */
interface RecentEvent {
  sequence: number
  tabId: number
  at: number
  apply: () => void
}

type ReadySubmissionHandler = (
  tabId: number,
  frameId: number,
  submitted: SubmittedLoginInput,
  page: URL,
  trace?: ActivityContext,
) => Promise<void> | void

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname
  } catch {
    return null
  }
}

/** The fields of the page the login was sent from, or null once the tab shows another. */
async function signInFields(
  tabId: number,
  signInPage: URL,
  parentId?: number,
): Promise<FieldInfo | null> {
  const page = await frameUrl(tabId, 0)
  const isSignInPage =
    page?.origin === signInPage.origin && page.pathname === signInPage.pathname
  if (!isSignInPage) return null
  return sendToFrame(tabId, 0, { type: "fieldInfo" }, parentId).catch(
    () => null,
  )
}

/**
 * Delays showing a save prompt until the site's login request or Post-Redirect-Get navigation
 * finishes, discarding submissions whose auth request returns 4xx/5xx or fails on the network, and
 * those after which the site asks for the password again.
 * Falls back after a short timeout when a page signs in without an observed HTTP request.
 *
 * The login request can finish while the submission's page is still being looked up, so events
 * of the tab that arrive meanwhile are applied once the submission waits.
 */
export class SubmissionGate {
  private readonly pending = new Map<number, PendingSubmission>()
  private readonly recent: RecentEvent[] = []
  private nextSequence = 0

  constructor(
    private readonly onReady: ReadySubmissionHandler,
    /** Asks to be told of script requests, which are not observed all the time. */
    private readonly watchRequests: () => void = () => {},
  ) {}

  /** The user acts on a page with a login form, so a submission may follow. */
  expect(): void {
    this.watchRequests()
  }

  async submit(
    tabId: number,
    frameId: number,
    submitted: SubmittedLoginInput,
    knownPage?: URL,
    parentId?: number,
  ): Promise<void> {
    this.watchRequests()
    const firstEvent = this.nextSequence
    const page = knownPage ?? (await frameUrl(tabId, frameId))
    if (!page) return diagnostics.log("submission.noPage", { parentId })
    const trace = diagnostics.context(parentId, page.hostname)
    // Username-only steps never show a prompt and must be remembered before the next step loads.
    if (!submitted.password) {
      await this.onReady(tabId, frameId, submitted, page, trace)
      return
    }
    this.cancel(tabId, "submission.replaced")
    trace?.log("submission.wait", { timeoutMs: NO_REQUEST_TIMEOUT_MS })
    const entry: PendingSubmission = {
      trace,
      tabId,
      frameId,
      page,
      site: siteDomainOf(page.hostname),
      submitted,
      awaitingComplete: false,
      loadsDocument: false,
      refused: false,
      timer: setTimeout(
        () => void this.flush(tabId, NO_REQUEST_TIMEOUT_MS),
        NO_REQUEST_TIMEOUT_MS,
      ),
    }
    this.pending.set(tabId, entry)
    for (const event of this.recent) {
      if (event.sequence >= firstEvent && event.tabId === tabId) event.apply()
    }
  }

  onBeforeRequest(details: RequestDetails): void {
    this.observe(details.tabId, () => this.beforeRequest(details))
  }

  onBeforeRedirect(details: RequestDetails): void {
    this.observe(details.tabId, () => this.beforeRedirect(details))
  }

  onCompleted(details: RequestDetails): void {
    this.observe(details.tabId, () => this.completed(details))
  }

  onErrorOccurred(details: RequestDetails): void {
    this.observe(details.tabId, () => this.errorOccurred(details))
  }

  onTabUpdated(tabId: number, status?: string): void {
    this.observe(tabId, () => this.tabUpdated(tabId, status))
  }

  /**
   * The content script of a new page in the tab knows its fields and can show the prompt. The
   * tab's "complete" can come sooner, and on a page with slow pictures much later.
   */
  onPageReady(tabId: number): void {
    const entry = this.pending.get(tabId)
    if (entry?.awaitingComplete) void this.judgeAnswer(entry)
  }

  /**
   * Passes a login on unless the sign-in page came back with an empty password field. Sites that
   * render their pages on the server answer a wrong password so, with an ordinary status, while a
   * settings page at the same address shows the passwords it keeps.
   */
  private async judgeAnswer(entry: PendingSubmission): Promise<void> {
    const { tabId, page, submitted } = entry
    const fields = submitted.newPassword
      ? null
      : await signInFields(tabId, page, entry.trace?.parentId)
    if (this.pending.get(tabId) !== entry) return
    if (!fields?.asksForPassword) {
      await this.flush(tabId)
      return
    }
    entry.trace?.log("submission.hold", { timeoutMs: REFUSAL_HOLD_MS })
    entry.refused = true
    clearTimeout(entry.timer)
    entry.timer = setTimeout(() => void this.endHold(entry), REFUSAL_HOLD_MS)
  }

  /** Drops a refused login, unless a script has taken the password field away in the meantime. */
  private async endHold(entry: PendingSubmission): Promise<void> {
    const { tabId, page } = entry
    const fields = await signInFields(tabId, page, entry.trace?.parentId)
    if (this.pending.get(tabId) !== entry || !entry.refused) return
    // The user may be typing the password again, so the field need not be empty any more.
    if (fields?.fillsPassword) this.cancel(tabId, "submission.retry")
    else await this.flush(tabId)
  }

  /** Applies an event to the tab's waiting submission and keeps it for one still being registered. */
  private observe(tabId: number, apply: () => void): void {
    const now = Date.now()
    while (this.recent[0] && now - this.recent[0].at > RECENT_EVENTS_MS)
      this.recent.shift()
    this.recent.push({ sequence: this.nextSequence++, tabId, at: now, apply })
    apply()
  }

  private beforeRequest(details: RequestDetails): void {
    const entry = this.pending.get(details.tabId)
    if (!entry || !this.isRelevant(entry, details)) return
    if (details.type === "main_frame") this.awaitDocument(entry)
    else this.reschedule(entry, NAV_MAX_WAIT_MS)
  }

  private beforeRedirect(details: RequestDetails): void {
    const entry = this.pending.get(details.tabId)
    if (!entry || !this.isRelevant(entry, details)) return
    if (details.type === "main_frame") this.awaitDocument(entry)
  }

  private completed(details: RequestDetails): void {
    const entry = this.pending.get(details.tabId)
    if (!entry || !this.isRelevant(entry, details)) return
    const status = details.statusCode ?? 0
    if (status >= 400) {
      this.cancel(details.tabId, "submission.http", status)
      return
    }
    if (status >= 200 && status < 400 && !entry.refused) {
      if (details.type === "main_frame") this.awaitDocument(entry)
      else if (!entry.awaitingComplete)
        this.reschedule(entry, SETTLE_AFTER_OK_MS)
    }
  }

  private errorOccurred(details: RequestDetails): void {
    const entry = this.pending.get(details.tabId)
    if (!entry || !this.isRelevant(entry, details)) return
    // A redirect or page navigation frequently cancels in-flight requests with ERR_ABORTED.
    if (details.error === "net::ERR_ABORTED") return
    this.cancel(details.tabId, "submission.network")
  }

  private tabUpdated(tabId: number, status?: string): void {
    const entry = this.pending.get(tabId)
    if (!entry || entry.refused) return
    if (status === "loading") {
      entry.awaitingComplete = true
      this.reschedule(entry, NAV_MAX_WAIT_MS)
    } else if (
      status === "complete" &&
      entry.awaitingComplete &&
      !entry.loadsDocument
    ) {
      void this.flush(tabId)
    }
  }

  private awaitDocument(entry: PendingSubmission): void {
    entry.awaitingComplete = true
    entry.loadsDocument = true
    entry.refused = false
    this.reschedule(entry, NAV_MAX_WAIT_MS)
  }

  cancel(
    tabId: number,
    reason:
      | "submission.replaced"
      | "submission.http"
      | "submission.network"
      | "submission.retry"
      | "submission.cancelled" = "submission.cancelled",
    httpStatus?: number,
  ): void {
    const entry = this.pending.get(tabId)
    if (!entry) return
    clearTimeout(entry.timer)
    this.pending.delete(tabId)
    entry.trace?.log(reason, { httpStatus })
  }

  private reschedule(entry: PendingSubmission, delayMs: number): void {
    clearTimeout(entry.timer)
    entry.timer = setTimeout(
      () => void this.flush(entry.tabId, delayMs),
      delayMs,
    )
  }

  private async flush(tabId: number, delayMs?: number): Promise<void> {
    const entry = this.pending.get(tabId)
    if (!entry) return
    clearTimeout(entry.timer)
    this.pending.delete(tabId)
    const { trace } = entry
    if (delayMs === NO_REQUEST_TIMEOUT_MS)
      trace?.log("submission.noRequest", { timeoutMs: delayMs })
    else if (delayMs === NAV_MAX_WAIT_MS)
      trace?.log("submission.timeout", { timeoutMs: delayMs })
    else
      trace?.log(
        delayMs === SETTLE_AFTER_OK_MS
          ? "submission.settled"
          : "submission.navigation",
      )
    try {
      await this.onReady(
        entry.tabId,
        entry.frameId,
        entry.submitted,
        entry.page,
        trace,
      )
    } catch (error) {
      trace?.log("submission.failed", { error: errorCode(error) })
    }
  }

  private isRelevant(
    entry: PendingSubmission,
    details: RequestDetails,
  ): boolean {
    if (entry.refused) return details.type === "main_frame"
    const method = details.method.toUpperCase()
    if (details.type === "main_frame" || details.type === "sub_frame")
      return MUTATING_METHODS.has(method) || entry.awaitingComplete
    if (details.type === "xmlhttprequest") {
      if (!MUTATING_METHODS.has(method)) return false
      const host = hostOf(details.url)
      return host !== null && siteDomainOf(host) === entry.site
    }
    return false
  }
}
