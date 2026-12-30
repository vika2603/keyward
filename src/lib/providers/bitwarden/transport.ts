import { bitwardenHttpActivity } from "@/lib/activity-http"
import { isRecord } from "@/lib/guards"
import { traceHttp } from "@/lib/http-trace"
import { fetchService } from "@/lib/service-http"
import { VaultError } from "../types"
import type { ServerUrls } from "./server"

/**
 * The server only issues tokens to its built-in client IDs and checks the client headers, so the
 * extension identifies itself as the official browser extension on Chrome.
 */
export const CLIENT_ID = "browser"
const CLIENT_VERSION = "2026.11.0"
export const DEVICE_TYPE_CHROME_EXTENSION = 2

/**
 * How long a request waits for the server's reply to begin, and then for each next part of its
 * body. Chrome stops an extension service worker whose fetch() response takes more than 30 seconds
 * to arrive, so a request gives up first and fails as a network error the views report. Only a
 * pause is limited, not the whole body: a large vault's sync can take longer than this to download
 * on a slow link.
 */
const RESPONSE_TIMEOUT_MS = 20_000
/**
 * Statuses whose reply has no content. Chrome still hands such a reply an empty body stream, and a
 * Response built with one of them refuses any body.
 */
const NO_CONTENT_STATUSES: ReadonlySet<number> = new Set([204, 205, 304])

function timeoutError(): DOMException {
  return new DOMException("The server did not answer in time", "TimeoutError")
}

/**
 * The body of a reply, failing once a read of it waits `RESPONSE_TIMEOUT_MS` for the next part.
 * The failure also aborts the request, so the browser stops downloading the rest.
 */
function pauseLimited(
  body: ReadableStream<Uint8Array>,
  request: AbortController,
): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        let timer: ReturnType<typeof setTimeout> | undefined
        const paused = new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(timeoutError()), RESPONSE_TIMEOUT_MS)
        })
        try {
          const part = await Promise.race([reader.read(), paused])
          if (part.done) controller.close()
          else controller.enqueue(part.value)
        } catch (error) {
          request.abort(error)
          void reader.cancel(error).catch(() => {})
          throw error
        } finally {
          clearTimeout(timer)
        }
      },
      cancel: (reason) => reader.cancel(reason),
    },
    // Parts are read only on demand, so the wait is timed only while something reads the body.
    { highWaterMark: 0 },
  )
}

/** The server answered with an error; one about the account's tokens or sign-in is an auth error. */
export class ApiError extends VaultError {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown> | null,
  ) {
    super(
      apiErrorMessage(body),
      isAuthReply(status, body) ? "bitwarden.auth" : "bitwarden.api",
    )
  }

  /** The refresh token or access token is no longer accepted. */
  get isAuthError(): boolean {
    return this.code === "bitwarden.auth"
  }
}

function isAuthReply(
  status: number,
  body: Record<string, unknown> | null,
): boolean {
  return (
    status === 401 ||
    (status === 400 && valueAt(body, "error") === "invalid_grant")
  )
}

/** The server could not be reached: no network, a refused connection or an address that does not answer. */
export class NetworkError extends VaultError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, "network", options)
  }
}

/**
 * The message the server wrote for users; empty when it wrote none, as a proxy's error page does.
 * The views show a message of their own then, and the error keeps the status.
 */
function apiErrorMessage(body: Record<string, unknown> | null): string {
  const text =
    valueAt(objectAt(body, "ErrorModel"), "Message") ??
    valueAt(body, "error_description") ??
    valueAt(body, "message") ??
    valueAt(body, "error")
  return typeof text === "string" ? text : ""
}

/** Reads a property of a server response, which uses PascalCase or camelCase depending on the endpoint. */
export function valueAt(object: unknown, name: string): unknown {
  if (!object || typeof object !== "object") return undefined
  const record = object as Record<string, unknown>
  if (name in record) return record[name]
  const lower = name.toLowerCase()
  const key = Object.keys(record).find(
    (candidate) => candidate.toLowerCase() === lower,
  )
  return key === undefined ? undefined : record[key]
}

/** A list in a response, or an empty one when the response has none there. */
export function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

/** A nested object of a server response, or undefined when there is none at that name. */
export function objectAt(
  object: unknown,
  name: string,
): Record<string, unknown> | undefined {
  const value = valueAt(object, name)
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : undefined
}

interface RequestOptions {
  method?: "POST" | "PUT" | "DELETE"
  headers?: HeadersInit
  body?: Record<string, unknown> | URLSearchParams
  accessToken?: string
}

type EndpointRequest = [
  service: "api" | "identity",
  path: `/${string}`,
  init?: RequestOptions,
  // The local activity ID is separate from every option that could reach fetch.
  parentId?: number,
]

function responseFailure(signal: AbortSignal, ok: boolean, error: unknown) {
  if (signal.reason?.name === "TimeoutError") return "timeout"
  if (!ok) return "http"
  if (error instanceof NetworkError && !(error.cause instanceof SyntaxError))
    return "network"
  return "invalidResponse"
}

/** Shared HTTP policy for the identity and vault endpoints. */
export class BitwardenTransport {
  constructor(
    private readonly urls: ServerUrls,
    private readonly parentId?: number,
  ) {}

  private async send<T>(
    [service, path, init = {}, parentId]: EndpointRequest,
    read: (response: Response) => Promise<T>,
  ): Promise<T> {
    // A configured endpoint may itself include a path, even on a separate host.
    const url = this.urls[service] + path
    const headers = new Headers({
      Accept: "application/json",
      "Bitwarden-Client-Name": CLIENT_ID,
      "Bitwarden-Client-Version": CLIENT_VERSION,
      "Device-Type": String(DEVICE_TYPE_CHROME_EXTENSION),
    })
    const { accessToken, body, headers: extraHeaders, ...options } = init
    const request = new AbortController()
    const requestInit: RequestInit = {
      ...options,
      headers,
      signal: request.signal,
    }
    if (body instanceof URLSearchParams) {
      headers.set(
        "Content-Type",
        "application/x-www-form-urlencoded; charset=utf-8",
      )
      requestInit.body = body
    } else if (body !== undefined) {
      headers.set("Content-Type", "application/json; charset=utf-8")
      requestInit.body = JSON.stringify(body)
    }
    new Headers(extraHeaders).forEach((value, key) => {
      headers.set(key, value)
    })
    if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`)
    const span = traceHttp(parentId ?? this.parentId, () => ({
      source: "bitwarden",
      ...bitwardenHttpActivity(
        service,
        path,
        init.method ?? "GET",
        body !== undefined,
        RESPONSE_TIMEOUT_MS,
      ),
    }))
    const timeout = setTimeout(
      () => request.abort(timeoutError()),
      RESPONSE_TIMEOUT_MS,
    )
    let response: Response
    try {
      response = await fetchService(url, requestInit)
    } catch (error) {
      span?.finish(request.signal.aborted ? "timeout" : "network")
      throw new NetworkError("The server could not be reached", {
        cause: error,
      })
    } finally {
      clearTimeout(timeout)
    }
    const httpStatus = response.status
    span?.headers(httpStatus)
    try {
      if (response.body && !NO_CONTENT_STATUSES.has(httpStatus))
        response = new Response(pauseLimited(response.body, request), {
          status: httpStatus,
          statusText: response.statusText,
          headers: response.headers,
        })
      const result = await read(response)
      span?.finish(response.ok ? undefined : "http")
      return result
    } catch (error) {
      span?.finish(responseFailure(request.signal, response.ok, error))
      throw error
    }
  }

  /**
   * The reply's JSON object, or null when it has none, such as a body that is not JSON or JSON
   * that is not an object. A successful reply whose JSON cannot be read, such as a captive
   * portal's page or a body cut off, fails as not reaching the server; an error reply keeps its
   * status.
   */
  private async json(
    response: Response,
  ): Promise<Record<string, unknown> | null> {
    const type = response.headers.get("content-type") ?? ""
    if (!type.includes("json")) return null
    let body: unknown
    try {
      body = await response.json()
    } catch (error) {
      if (!response.ok) return null
      throw new NetworkError("The server's reply could not be read", {
        cause: error,
      })
    }
    return isRecord(body) ? body : null
  }

  private async expectJson(
    response: Response,
  ): Promise<Record<string, unknown>> {
    const body = await this.json(response)
    if (!response.ok || !body) throw new ApiError(response.status, body)
    return body
  }

  sendJson(...request: EndpointRequest): Promise<Record<string, unknown>> {
    return this.send(request, (response) => this.expectJson(response))
  }

  /** The modern prelogin endpoint falls back on HTTP failure without reading its error body. */
  sendJsonIfOk(
    ...request: EndpointRequest
  ): Promise<Record<string, unknown> | null> {
    return this.send(request, async (response) =>
      response.ok ? this.expectJson(response) : null,
    )
  }

  sendVoid(...request: EndpointRequest): Promise<void> {
    return this.send(request, (response) => this.expectOk(response))
  }

  sendText(...request: EndpointRequest): Promise<string> {
    return this.send(request, async (response) => {
      await this.expectOk(response)
      try {
        return await response.text()
      } catch (error) {
        throw new NetworkError("The server's reply could not be read", {
          cause: error,
        })
      }
    })
  }

  private async expectOk(response: Response): Promise<void> {
    if (!response.ok)
      throw new ApiError(response.status, await this.json(response))
  }
}
