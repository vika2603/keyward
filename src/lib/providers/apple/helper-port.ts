import { localActivity } from "@/lib/activity-details"
import { type ActivityContext, diagnostics } from "@/lib/diagnostics"
import { isRecord } from "@/lib/guards"
import { isHostName } from "@/lib/site"
import { VaultError } from "../types"
import { plainReplyStats, type QuerySummary } from "./helper-diagnostics"
import {
  Cmd,
  type HelperNotification,
  isHelperNotification,
  QueryStatus,
} from "./protocol"

/**
 * The host that scripts/setup.sh registers for Keyward. It starts the same helper as
 * Apple's own host, com.apple.passwordmanager, which admits only Apple's extensions.
 */
const HOST_NAME = "keyward.passwords"

export interface HelperMessage {
  cmd: number
  frameId?: number
  [key: string]: unknown
}

/** What the port reports besides the replies its requests wait for. */
export interface HelperPortEvents {
  onNotification: (command: HelperNotification) => void
  onDisconnect: (reason: string | undefined) => void
}

interface Waiter {
  detail?: ActivityContext
  replyCmd: number
  /** The frame ID the request carried for the helper to echo; none on requests sent without one. */
  tag: number | undefined
  newestOnly: boolean
  stopListening?: () => void
  resolve: (message: HelperMessage) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout> | undefined
}

/** The port to the helper closed or was never open, so Passwords cannot be reached. */
class HelperDisconnectedError extends VaultError {
  constructor(message: string) {
    super(message, "apple.unavailable")
  }
}

/** The helper did not answer in time, so Passwords cannot be reached. */
class HelperTimeoutError extends VaultError {
  constructor(message: string) {
    super(message, "apple.unavailable")
  }
}

/**
 * Why the browser could not reach the helper: no host manifest names Keyward's host yet, the one
 * there admits other extension IDs, or the helper started and stopped without answering.
 */
export type HelperProblem = "notSetUp" | "otherExtension" | "helperStopped"

/** Tells the problem from Chrome's messages for a native host, which are not translated. */
export function helperProblemOf(failure: unknown): HelperProblem | undefined {
  if (failure instanceof HelperTimeoutError) return "helperStopped"
  const message = failure instanceof Error ? failure.message : String(failure)
  if (message.includes("native messaging host not found")) return "notSetUp"
  if (message.includes("native messaging host is forbidden"))
    return "otherExtension"
  if (/Native host has exited|Failed to start native messaging/.test(message))
    return "helperStopped"
  return undefined
}

/** Whether the problem goes away only with the one-time setup on the Mac. */
export function isSetupProblem(problem: HelperProblem | undefined): boolean {
  return problem === "notSetUp" || problem === "otherExtension"
}

/** Whether the browser starts the helper and gets its hello, or why not. */
export type HelperCheck =
  | { reached: true }
  | { reached: false; problem?: HelperProblem; error: string }

/**
 * Starts the helper on a port of its own and waits for its hello, then lets it go. A session on
 * another port stays as it is, and the answer does not rest on a connection made before the host
 * manifest changed: an open port keeps working after the manifest is removed.
 */
export function checkHelper(timeoutMs: number): Promise<HelperCheck> {
  return new Promise((resolve) => {
    let port: Browser.runtime.Port
    try {
      port = browser.runtime.connectNative(HOST_NAME)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      resolve({
        reached: false,
        problem: helperProblemOf(message),
        error: message,
      })
      return
    }
    const finish = (check: HelperCheck) => {
      clearTimeout(timer)
      port.disconnect()
      resolve(check)
    }
    const timer = setTimeout(
      () =>
        finish({
          reached: false,
          problem: "helperStopped",
          error: "Apple Passwords helper did not answer",
        }),
      timeoutMs,
    )
    port.onMessage.addListener((message: HelperMessage) => {
      if (message.cmd === Cmd.Hello) finish({ reached: true })
    })
    port.onDisconnect.addListener(() => {
      clearTimeout(timer)
      const reason =
        browser.runtime.lastError?.message ??
        "Apple Passwords helper disconnected"
      resolve({
        reached: false,
        problem: helperProblemOf(reason),
        error: reason,
      })
    })
    port.postMessage({ cmd: Cmd.Hello })
  })
}

/** A newer request waiting for the same reply replaced this one. */
export class SupersededError extends Error {}

export interface RequestOptions {
  /** Debug metadata only. Never included in a native message. */
  parentId?: number
  includeLoginLabels?: boolean
  /** Per encrypted exchange. The session reports the outcome only after reading its reply. */
  queryActivity?: {
    finish?: (
      queryStatus?: number,
      summarize?: (trace: boolean) => QuerySummary,
    ) => void
  }
  stats?: {
    action?: number
    hasUsername?: boolean
    frames?: number
    hasUrl?: boolean
  }
  /** null waits without limit, for replies that follow a system prompt. */
  timeoutMs: number | null
  /** The command number of the reply when it differs from the request's. */
  replyCmd?: number
  /**
   * Gives the request a frame ID of its own, which the helper echoes in the reply, so the reply
   * answers this request alone.
   */
  tagged?: boolean
  /**
   * A new request for the same reply ends this one while it waits, as when the user leaves a
   * Touch ID prompt unanswered and asks again.
   */
  newestOnly?: boolean
  /** Stop waiting without ending the shared native connection. */
  signal?: AbortSignal
}

/** Use protocol constants even for custom requests with a caller-supplied query name. */
function appleOperation(cmd: number, source: "background" | "helper") {
  const operation = Object.entries(Cmd).find(([, code]) => code === cmd)?.[0]
  return {
    channel: "apple" as const,
    source,
    operation: operation ?? "Custom",
    cmd,
  }
}

function queryOutcome(queryStatus?: number) {
  if (queryStatus === undefined || !Number.isSafeInteger(queryStatus))
    return { status: "error", error: "invalidResponse" } as const
  const result = { queryStatus }
  if (queryStatus === QueryStatus.InvalidSession)
    return { status: "error", error: "locked", result } as const
  if (
    queryStatus !== QueryStatus.Success &&
    queryStatus !== QueryStatus.NoResults
  )
    return { status: "error", error: "apple.query", result } as const
  return {
    status: "ok",
    result,
  } as const
}

/**
 * The native messaging connection to Apple's helper. Replies carry no request ID. The helper
 * echoes a request's tab and frame IDs, which Apple's extension uses to send each reply to the
 * frame that asked; this port puts a number of its own in the frame ID instead, so a reply finds
 * its request, and one that comes after its request gave up is dropped. Replies without a frame
 * ID go to the oldest request waiting for that command. An open port also keeps the extension's
 * service worker running.
 */
export class HelperPort {
  private port: Browser.runtime.Port | null = null
  private readonly waiters = new Set<Waiter>()
  private lastTag = 0

  constructor(private readonly listeners: HelperPortEvents) {}

  get connected(): boolean {
    return this.port !== null
  }

  connect(): void {
    if (this.port) return
    const port = browser.runtime.connectNative(HOST_NAME)
    this.port = port
    port.onMessage.addListener((message: HelperMessage) => {
      if (this.port === port) this.dispatch(message)
    })
    port.onDisconnect.addListener(() => {
      const reason = browser.runtime.lastError?.message
      if (this.port !== port) return
      this.port = null
      this.failAll(
        new HelperDisconnectedError(
          reason ?? "Apple Passwords helper disconnected",
        ),
      )
      this.listeners.onDisconnect(reason)
    })
  }

  disconnect(): void {
    const port = this.port
    if (!port) return
    this.port = null
    try {
      port.postMessage({ cmd: Cmd.End })
    } catch {
      // The port may already be closing.
    }
    port.disconnect()
    this.failAll(new HelperDisconnectedError("Disconnected"))
  }

  post(message: HelperMessage): void {
    if (!diagnostics.enabled) {
      this.send(message)
      return
    }
    const span = diagnostics.begin(appleOperation(message.cmd, "background"))
    try {
      this.send(message)
      span?.finish({ status: "ok" })
    } catch (error) {
      span?.finish({ status: "error", error: "disconnected" })
      throw error
    }
  }

  /** A request and a one-way post each record their own outcome. */
  private send(message: HelperMessage): void {
    if (!this.port)
      throw new HelperDisconnectedError(
        "Apple Passwords helper is not connected",
      )
    try {
      this.port.postMessage(message)
    } catch (error) {
      // Chrome refuses a message to a port that closed before it reported the disconnect.
      throw new HelperDisconnectedError(
        error instanceof Error ? error.message : String(error),
      )
    }
  }

  request(
    message: HelperMessage,
    options: RequestOptions,
  ): Promise<HelperMessage> {
    const { signal } = options
    const replyCmd = options.replyCmd ?? message.cmd
    const url =
      options.queryActivity &&
      message.cmd === Cmd.GetLoginNamesForUrl &&
      typeof message.url === "string" &&
      isHostName(message.url)
        ? localActivity.host(message.url)
        : undefined
    const span = diagnostics.enabled
      ? diagnostics.begin({
          ...appleOperation(message.cmd, "background"),
          replyCmd,
          ...(options.parentId !== undefined && { parentId: options.parentId }),
          params: {
            ...options.stats,
            ...(url && { url }),
            tagged: !!options.tagged,
            newestOnly: !!options.newestOnly,
            hasTimeout: options.timeoutMs !== null,
            ...(options.timeoutMs !== null && { timeoutMs: options.timeoutMs }),
          },
        })
      : undefined
    if (signal?.aborted) {
      span?.finish({ status: "cancelled", error: "cancelled" })
      return Promise.reject(signal.reason)
    }
    const newestOnly = Boolean(options.newestOnly)
    if (newestOnly) {
      for (const earlier of this.waiters) {
        if (earlier.newestOnly && earlier.replyCmd === replyCmd)
          this.settle(earlier).reject(
            new SupersededError("Replaced by a newer request"),
          )
      }
    }
    const tag = options.tagged ? ++this.lastTag : undefined
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        replyCmd,
        tag,
        newestOnly,
        resolve,
        reject,
        timer: undefined,
      }
      if (span) {
        if (diagnostics.tracing) waiter.detail = diagnostics.context(span.id)
        const query = options.queryActivity
        waiter.resolve = (reply) => {
          if (query) {
            query.finish = (status, summarize) => {
              const outcome = queryOutcome(status)
              if (outcome.status !== "ok" || !summarize)
                return span.finish(outcome)
              span.finish(outcome, () => {
                const { result, matchedLogins } = summarize(
                  !!waiter.detail && diagnostics.tracing,
                )
                return {
                  result: { ...outcome.result, ...result },
                  ...(matchedLogins && { matchedLogins }),
                }
              })
            }
          } else
            span.finish({ status: "ok" }, () =>
              waiter.detail && diagnostics.tracing
                ? { result: plainReplyStats(reply) }
                : {},
            )
          resolve(reply)
        }
        waiter.reject = (error) => {
          if (signal?.aborted)
            span.finish({ status: "cancelled", error: "cancelled" })
          else if (error instanceof SupersededError)
            span.finish({ status: "cancelled", error: "superseded" })
          else if (error instanceof HelperTimeoutError)
            span.finish({ status: "error", error: "timeout" })
          else if (error instanceof HelperDisconnectedError)
            span.finish({ status: "error", error: "disconnected" })
          else span.finish({ status: "error", error: "failed" })
          reject(error)
        }
      }
      if (options.timeoutMs !== null) {
        waiter.timer = setTimeout(() => {
          this.settle(waiter).reject(
            new HelperTimeoutError(
              `Apple Passwords helper did not answer command ${message.cmd}`,
            ),
          )
        }, options.timeoutMs)
      }
      if (signal) {
        const cancel = () => this.settle(waiter).reject(signal.reason)
        signal.addEventListener("abort", cancel)
        waiter.stopListening = () => signal.removeEventListener("abort", cancel)
      }
      this.waiters.add(waiter)
      try {
        waiter.detail?.log("apple.send", {
          cmd: message.cmd,
          tagged: tag !== undefined,
          pendingRequests: this.waiters.size,
        })
        // Apple's extension sends a tab ID with every frame ID, so this request carries one too.
        this.send(
          tag === undefined ? message : { ...message, tabId: 0, frameId: tag },
        )
      } catch (error) {
        this.settle(waiter).reject(
          error instanceof Error ? error : new Error(String(error)),
        )
      }
    })
  }

  /** Stops a waiter from waiting and hands it back to be resolved or rejected. */
  private settle(waiter: Waiter): Waiter {
    waiter.stopListening?.()
    clearTimeout(waiter.timer)
    this.waiters.delete(waiter)
    return waiter
  }

  private dispatch(message: HelperMessage): void {
    // Never satisfy a pending query with a push event, even if replyCmd was overridden.
    if (isHelperNotification(message.cmd)) {
      if (diagnostics.enabled)
        diagnostics.event(appleOperation(message.cmd, "helper"))
      this.listeners.onNotification(message.cmd)
      return
    }
    const { cmd, frameId } = message
    let fallback: Waiter | undefined
    for (const waiter of this.waiters) {
      if (waiter.replyCmd !== cmd) continue
      if (typeof frameId !== "number" || waiter.tag === frameId) {
        waiter.detail?.log("apple.reply", {
          cmd,
          replyMatch: typeof frameId === "number" ? "tag" : "oldest",
          pendingRequests: this.waiters.size - 1,
        })
        this.settle(waiter).resolve(message)
        return
      }
      // Prefer a matching frame ID over an untagged request for the same command.
      if (waiter.tag === undefined) fallback ??= waiter
    }
    if (fallback) {
      fallback.detail?.log("apple.reply", {
        cmd,
        replyMatch: "fallback",
        pendingRequests: this.waiters.size - 1,
      })
      this.settle(fallback).resolve(message)
    } else if (diagnostics.tracing && Number.isSafeInteger(cmd)) {
      // A late reply to a cancelled, timed-out or replaced request has no known parent.
      diagnostics.log("apple.unmatched", {
        cmd,
        tagged: typeof frameId === "number",
        pendingRequests: this.waiters.size,
      })
    }
  }

  private failAll(error: Error): void {
    for (const waiter of this.waiters) this.settle(waiter).reject(error)
  }
}

/** A helper message's payload, which the helper sends as JSON text or as an object. */
export function payloadOf(message: HelperMessage): Record<string, unknown> {
  const payload: unknown =
    typeof message.payload === "string"
      ? JSON.parse(message.payload)
      : message.payload
  if (isRecord(payload)) return payload
  throw new VaultError(
    `Helper reply to command ${message.cmd} has no payload`,
    "apple.protocol",
  )
}
