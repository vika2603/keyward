import { type Span, SpanStatusCode } from "@opentelemetry/api"
import { localActivity, type ProtocolDetails } from "./activity-details"
import {
  type EventDetails,
  eventFields,
  LOG_EVENTS,
  LOG_LEVELS,
  type LogLevel,
  type LogMessage,
  logLevel,
} from "./activity-log"
import { utf8 } from "./bytes"
import type { ErrorCode } from "./error-codes"
import { isRecord } from "./guards"
import { localTracer, onSpanEnd, parentContext } from "./telemetry"

/** Values are counts and flags only. Never accept a request body, raw response, URL or error text. */
export const ACTIVITY_FIELDS = [
  "action",
  "hasBody",
  "hasCode",
  "isTopFrame",
  "hasUsername",
  "hasPassword",
  "customFields",
  "confirmed",
  "passkeys",
  "hasPreferredLogin",
  "frames",
  "hasUrl",
  "passive",
  "withoutCodes",
  "statusOnly",
  "pageOnly",
  "paused",
  "hasQuery",
  "hasScope",
  "vaults",
  "ready",
  "locked",
  "unavailable",
  "failed",
  "matches",
  "items",
  "apple",
  "bitwarden",
  "fieldCount",
  "cmd",
  "replyCmd",
  "entries",
  "pendingRequests",
  "passwordEntries",
  "codeEntries",
  "authenticatorEntries",
  "withCodes",
  "keepsLogins",
  "canFillCodes",
  "canSaveWithoutUsername",
  "hasError",
  "queryStatus",
  "period",
  "expiresAt",
  "booleanResult",
  "hasPage",
  "matchAttempted",
  "configured",
  "excluded",
  "queried",
  "siteEnabled",
  "https",
  "customPort",
  "defaultMatch",
  "equivalentGroups",
  "cacheHit",
  "requiresSecondStep",
  "refreshed",
  "fallback",
  "cancelled",
  "saveTargets",
  "candidates",
  "checks",
  "unreadable",
  "domainMatches",
  "hostMatches",
  "prefixMatches",
  "exactMatches",
  "regexMatches",
  "hosts",
  "siteQuery",
  "listed",
  "invalidEntries",
  "neverSavedEntries",
  "emptyUsernames",
  "skippedHosts",
  "secondaryHostMatches",
  "differentSiteDuplicates",
  "portCollisions",
  "noAddresses",
  "disabledLogins",
  "portMismatches",
  "cachedUnreadable",
  "siteFiltered",
  "duplicates",
  "sharedRequests",
  "codeLookupFailed",
  "logins",
  "notes",
  "archived",
  "trashed",
  "tagged",
  "newestOnly",
  "hasTimeout",
  "timeoutMs",
  "headersMs",
] as const

export type ActivityStats = ProtocolDetails &
  Partial<Record<(typeof ACTIVITY_FIELDS)[number], boolean | number>>

// TypeScript permits extra properties on a projected object. Copy only known counts and flags.
export function activityCounts(input: ActivityStats): ActivityStats {
  const stats: Record<string, number | boolean> = {}
  for (const key of ACTIVITY_FIELDS) {
    const value = input[key]
    if (
      typeof value === "boolean" ||
      (typeof value === "number" && Number.isFinite(value))
    )
      stats[key] = value
  }
  return stats
}

/** Scoped to one lookup, including when providers run concurrently. */
export interface LookupTrace {
  id: number
  detail?: ActivityContext
  includeLoginLabels?: boolean
  result: ActivityStats
}

export interface Activity {
  level?: LogLevel
  channel:
    | "runtime"
    | "match"
    | "page"
    | "apple"
    | "http"
    | "clipboard"
    | "worker"
  source: string
  operation: string
  params?: ActivityStats
  host?: string
  parentId?: number
  cmd?: number
  replyCmd?: number
  method?: string
}

interface Completion {
  status: "ok" | "error" | "cancelled"
  httpStatus?: number
  error?:
    | ErrorCode
    | "timeout"
    | "disconnected"
    | "failed"
    | "superseded"
    | "invalidResponse"
    | "http"
  result?: ActivityStats
  /** Only the extension view receives these local labels. Reports omit this field. */
  matchedLogins?: { username: string; host?: string }[]
  host?: string
}

export type Summary = Pick<Completion, "host" | "result" | "matchedLogins"> & {
  status?: "error" | "cancelled"
}
export type LogEntry = Activity &
  Omit<Completion, "status"> & {
    id: number
    traceId?: string
    spanId?: string
    startedAt: number
    durationMs?: number
    status: Completion["status"] | "pending" | "event" | "stopped"
  }

export interface ActivityHistory {
  recording: boolean
  entries: LogEntry[]
  dropped: number
}

export interface ActivitySnapshot extends ActivityHistory {
  bytesUsed: number
  limitMb: number
  memoryOnly?: boolean
  preferencesError?: boolean
}

/** After the initial snapshot, the port sends only new or replaced rows. */
export type ActivityUpdate = ActivitySnapshot & { oldestId?: number }

export const MAX_ENTRIES = 20_000
export const MEBIBYTE = 1024 * 1024
export const DEFAULT_LOG_MB = 5
export const LOG_CAPACITIES: readonly number[] = [1, 2, DEFAULT_LOG_MB, 10, 20]
export type ActivityCommand = "start" | "stop" | "clear" | { limitMb: number }
export function isLogCapacity(value: unknown): value is number {
  return typeof value === "number" && LOG_CAPACITIES.includes(value)
}
export const ACTIVITY_PORT = "extension-activity"

/** A bounded journal in the worker. Each completion updates its own row. */
export class Diagnostics {
  private recording = false
  private threshold: LogLevel = "TRACE"
  private until?: number
  private sequence = 0
  private dropped = 0
  private limitMb = DEFAULT_LOG_MB
  private bytesUsed = 0
  private readonly entries = new Map<
    number,
    { entry: LogEntry; bytes: number }
  >()
  // Unpublished requests keep their start order without consuming retained slots.
  private readonly reserved = new Set<number>()
  private readonly listeners = new Set<() => void>()

  private generation = 0

  log<K extends LogMessage>(
    operation: K,
    details?: EventDetails<NoInfer<K>> & Pick<Activity, "host" | "parentId">,
  ) {
    if (!this.enabled) return
    const { channel, source, level } = LOG_EVENTS[operation]
    if (level === "TRACE" && this.threshold !== "TRACE") return
    this.append(
      {
        channel,
        source,
        operation,
        level:
          operation === "apple.phase" && details?.hasError ? "WARN" : level,
        host: details?.host,
        parentId: details?.parentId,
        params: eventFields(operation, details),
        error: details?.error,
        httpStatus: details?.httpStatus,
      },
      "event",
    )
  }

  /** Bound only to this recording. A deferred decision must not cross a clear or stop. */
  context(parentId?: number, host?: string) {
    if (!this.enabled) return
    const generation = this.generation
    return {
      parentId,
      log: <K extends LogMessage>(
        name: K,
        details?: EventDetails<NoInfer<K>>,
      ) => {
        if (generation === this.generation)
          this.log(name, Object.assign({ host, parentId }, details))
      },
    }
  }

  get enabled() {
    return (
      this.recording && (this.until === undefined || Date.now() < this.until)
    )
  }

  get tracing() {
    return this.enabled && this.threshold === "TRACE"
  }

  configure(level: LogLevel, until?: number) {
    this.threshold = level
    this.until = until
  }

  private accepts(entry: LogEntry) {
    return (
      LOG_LEVELS.indexOf(logLevel(entry)) >= LOG_LEVELS.indexOf(this.threshold)
    )
  }

  get snapshot(): ActivitySnapshot {
    let position = this.entries.size - this.reserved.size
    const entries = new Array<LogEntry>(position)
    for (const row of this.entries.values()) {
      if (row.bytes) entries[--position] = row.entry
    }
    return {
      recording: this.enabled,
      entries,
      limitMb: this.limitMb,
      bytesUsed: this.bytesUsed,
      dropped: this.dropped,
    }
  }

  restore(snapshot: ActivityHistory) {
    this.recording = snapshot.recording
    this.dropped = snapshot.dropped
    for (const entry of snapshot.entries.slice(0, MAX_ENTRIES).reverse()) {
      this.sequence = Math.max(this.sequence, entry.id)
      this.put(
        entry.status === "pending"
          ? { ...entry, status: "error", error: "interrupted" }
          : entry,
      )
    }
    this.log("worker.restart")
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private changed() {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch {
        // Losing a diagnostics subscriber must never affect the operation being observed.
        this.listeners.delete(listener)
      }
    }
  }

  setRecording(recording: boolean) {
    if (recording === this.recording) return
    this.recording = recording
    if (!recording) {
      this.generation++
      // A stop freezes the snapshot. The original operations continue unaffected.
      for (const id of this.reserved) this.entries.delete(id)
      this.reserved.clear()
      for (const { entry } of this.entries.values()) {
        if (entry.status === "pending")
          this.put({ ...entry, status: "stopped" })
      }
    }
    this.changed()
  }

  clear() {
    this.generation++
    this.entries.clear()
    this.reserved.clear()
    this.bytesUsed = 0
    this.dropped = 0
    this.changed()
  }

  setLimit(limitMb: number) {
    if (!isLogCapacity(limitMb) || limitMb === this.limitMb) return
    this.limitMb = limitMb
    this.trim()
    this.changed()
  }

  // Measure the UTF-8 JSON of each row once per revision, before session compression.
  private put(entry: LogEntry) {
    const bytes = utf8(JSON.stringify(entry)).byteLength
    this.bytesUsed += bytes - (this.entries.get(entry.id)?.bytes ?? 0)
    this.entries.set(entry.id, { entry, bytes })
    this.trim()
  }

  private trim() {
    const limit = this.limitMb * MEBIBYTE
    let retained = this.entries.size - this.reserved.size
    if (retained <= MAX_ENTRIES && this.bytesUsed <= limit) return
    for (const [id, row] of this.entries) {
      this.entries.delete(id)
      if (this.reserved.delete(id)) continue
      this.bytesUsed -= row.bytes
      this.dropped++
      if (--retained <= MAX_ENTRIES && this.bytesUsed <= limit) break
    }
  }

  private append(
    activity: Activity & Pick<LogEntry, "error" | "httpStatus">,
    status: "pending" | "event",
    span?: Span,
  ) {
    const ids = span?.spanContext()
    const traceId = ids?.traceId ?? this.parent(activity)?.traceId
    const entry: LogEntry = {
      ...(traceId && { traceId }),
      ...(ids && { spanId: ids.spanId }),
      ...activity,
      status,
      id: ++this.sequence,
      startedAt: Date.now(),
    }
    // Reserve start order until the outcome determines the level. Excluded requests
    // never reach subscribers, storage or the log's byte budget.
    if (this.accepts(entry)) {
      this.put(entry)
      this.changed()
    } else if (status === "pending") {
      if (this.reserved.size >= MAX_ENTRIES) {
        const oldest = this.reserved.values().next().value
        if (oldest !== undefined) {
          this.reserved.delete(oldest)
          this.entries.delete(oldest)
        }
      }
      this.reserved.add(entry.id)
      this.entries.set(entry.id, { entry, bytes: 0 })
    }
    return entry
  }

  event(activity: Activity) {
    if (this.enabled) this.append(activity, "event")
  }

  private parent(activity: Activity) {
    if (activity.parentId !== undefined)
      return this.entries.get(activity.parentId)?.entry
    return undefined
  }

  /** Keep pending rows visible and project the final result only while the row still exists. */
  private observe(
    activity: Activity,
    span: Span,
    completion: () => Completion,
    summarize?: () => Summary,
  ) {
    const entry = this.append(activity, "pending", span)
    onSpanEnd(span, (durationMs) => {
      if (!this.enabled || this.entries.get(entry.id)?.entry !== entry) return
      let outcome = completion()
      if (summarize && outcome.status === "ok") {
        try {
          outcome = { ...outcome, ...summarize() }
        } catch {
          // A failed projection must never change the operation's result.
        }
      }
      const completed = { ...entry, ...outcome, durationMs }
      if (this.reserved.delete(entry.id) && !this.accepts(completed)) {
        this.entries.delete(entry.id)
        return
      }
      this.put(completed)
      this.changed()
    })
    return entry.id
  }

  /** For operations whose response arrives later through a separate browser callback. */
  begin(activity: Activity) {
    if (!this.enabled) return
    const span = localTracer().startSpan(
      activity.operation,
      {},
      parentContext(this.parent(activity)),
    )
    let outcome: Completion
    let project: (() => Summary) | undefined
    const id = this.observe(
      activity,
      span,
      () => outcome,
      () => project?.() ?? {},
    )
    return {
      id,
      finish: (value: Completion, summarize?: () => Summary) => {
        if (!span.isRecording()) return
        outcome = value
        project = summarize
        if (value.status === "error")
          span.setStatus({ code: SpanStatusCode.ERROR })
        span.end()
      },
    }
  }

  /** OpenTelemetry owns the asynchronous lifetime. Never let its default exception handler
   * capture message text, stack traces or method arguments. */
  withSpan<T>(
    activity: Activity,
    run: (trace?: LookupTrace) => Promise<T>,
    summarize?: (value: T, stats: ActivityStats) => Summary,
    failure: (error: unknown) => Completion["error"] = () => "failed",
  ): Promise<T> {
    if (!this.enabled) return run()
    const result: ActivityStats = {}
    let outcome: Completion = { status: "ok" }
    return localTracer().withSpan(
      activity.operation,
      {
        onException(error, span) {
          let code: Completion["error"] = "failed"
          try {
            code = failure(error)
          } catch {
            // A failed error projection must not replace the original rejection.
          }
          outcome = {
            status: code === "cancelled" ? "cancelled" : "error",
            error: code,
            ...(Object.keys(result).length && { result }),
          }
          if (code !== "cancelled")
            span.setStatus({ code: SpanStatusCode.ERROR })
        },
      },
      parentContext(this.parent(activity)),
      async (span) => {
        let value: T
        const id = this.observe(
          activity,
          span,
          () => outcome,
          summarize && (() => summarize(value, result)),
        )
        value = await run({
          id,
          result,
          detail: this.tracing ? this.context(id, activity.host) : undefined,
        })
        return value
      },
    )
  }

  track<T>(activity: Activity, send: () => Promise<T>): Promise<T> {
    return this.withSpan(
      activity,
      () => send(),
      (result) => summarizeReply(activity.operation, result),
    )
  }
}

/** Project known request fields before journaling. Passwords and codes never enter a span. */
export function requestActivity(
  operation: string,
  source: string,
  payload: unknown,
  senderUrl?: string,
  frameId?: number,
): Activity {
  const page =
    source === "contentScript" ? localActivity.page(senderUrl) : undefined
  const params: ActivityStats = {
    ...(operation === "popup.state" && {
      pageOnly: false,
      statusOnly: false,
    }),
    ...localActivity.parameters(operation, payload),
    ...(page && { url: page.url }),
    ...(source === "contentScript" &&
      frameId !== undefined && { isTopFrame: frameId === 0 }),
  }
  if (isRecord(payload)) {
    if (typeof payload.query === "string") params.hasQuery = !!payload.query
    if (typeof payload.scope === "string") params.hasScope = !!payload.scope
    if (
      operation === "options.appleProtocol" &&
      typeof payload.timeoutMs === "number"
    )
      params.timeoutMs = payload.timeoutMs
  }
  let host = page?.host
  if (
    source === "popup" &&
    isRecord(payload) &&
    [
      "popup.pin",
      "popup.resume",
      "popup.changePassword",
      "popup.compareSite",
    ].includes(operation)
  )
    host = localActivity.host(payload.host)
  return {
    channel: "runtime",
    operation,
    source,
    params,
    ...(host ? { host } : {}),
  }
}

/** A whitelist of numeric aggregates, shared by the popup reply and provider lookup. */
export function summarizeVaults(views: readonly unknown[]): ActivityStats {
  let includesContents = false
  let ready = 0,
    locked = 0,
    unavailable = 0,
    failed = 0,
    logins = 0,
    notes = 0,
    archived = 0,
    trashed = 0,
    apple = 0,
    bitwarden = 0
  for (const view of views) {
    if (!isRecord(view)) continue
    if ("notes" in view || "archived" in view || "trashed" in view)
      includesContents = true
    if (view.status === "ready") ready++
    if (view.status === "locked") locked++
    if (view.status === "unavailable") unavailable++
    if (view.error || view.errorCode) failed++
    const loginCount = Array.isArray(view.logins) ? view.logins.length : 0
    const noteCount = Array.isArray(view.notes) ? view.notes.length : 0
    const count = loginCount + noteCount
    logins += loginCount
    notes += noteCount
    if (Array.isArray(view.archived)) archived += view.archived.length
    if (Array.isArray(view.trashed)) trashed += view.trashed.length
    if (view.kind === "apple") apple += count
    if (view.kind === "bitwarden") bitwarden += count
  }
  return {
    vaults: views.length,
    ready,
    locked,
    unavailable,
    failed,
    matches: logins + notes,
    ...(includesContents && { logins, notes, archived, trashed }),
    apple,
    bitwarden,
  }
}

/** Describe the result at the boundary. Never attach the result itself to the journal. */
export function summarizeReply(
  operation: string,
  value: unknown,
  fields?: Record<string, unknown>,
): Pick<Completion, "host" | "result"> {
  if (
    operation === "popup.state" &&
    isRecord(value) &&
    Array.isArray(value.vaults)
  ) {
    const page = isRecord(value.page) ? value.page : null
    const address = localActivity.page(page?.url)
    const host = address?.host ?? localActivity.host(page?.host)
    return {
      ...(host && { host }),
      result: {
        ...(address && { url: address.url }),
        ...summarizeVaults(value.vaults),
        hasPage: page !== null,
        matchAttempted:
          page !== null && !fields?.pageOnly && !fields?.statusOnly,
        paused: page?.paused === true,
      },
    }
  }
  if (
    operation === "menu.state" &&
    isRecord(value) &&
    Array.isArray(value.vaults)
  ) {
    const host = localActivity.host(value.host)
    return {
      ...(host && { host }),
      result: {
        ...localActivity.project(value),
        ...summarizeVaults(value.vaults),
      },
    }
  }
  if (Array.isArray(value)) {
    if (operation === "bitwarden.accounts") {
      const ready = value.filter(
        (account) => isRecord(account) && account.unlocked === true,
      ).length
      return {
        result: { vaults: value.length, ready, locked: value.length - ready },
      }
    }
    if (operation === "popup.search") return { result: summarizeVaults(value) }
    if (operation === "popup.allItems") {
      const { matches, ...counts } = summarizeVaults(value)
      return { result: { ...counts, items: matches } }
    }
    return { result: { items: value.length } }
  }
  if (typeof value === "boolean") return { result: { booleanResult: value } }
  if (
    operation === "fill" &&
    isRecord(value) &&
    typeof value.filled === "boolean"
  )
    return {
      result: {
        booleanResult: value.filled,
        ...localActivity.project({ fillOutcome: value.fillOutcome }),
      },
    }
  const result = localActivity.reply(operation, value)
  if (operation === "generator.host") {
    const host = localActivity.host(value)
    return { ...(host && { host }), result }
  }
  if (
    isRecord(value) &&
    [
      "popup.httpAuth",
      "popup.codeSetup",
      "prompt.state",
      "popup.pageLink",
    ].includes(operation)
  ) {
    const host = localActivity.host(
      operation === "popup.pageLink" ? value.pageHost : value.host,
    )
    return { ...(host && { host }), result }
  }
  return { result }
}

export type ActivityContext = NonNullable<ReturnType<Diagnostics["context"]>>

export const diagnostics = /* @__PURE__ */ new Diagnostics()
