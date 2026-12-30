import type { bitwardenHttpActivity } from "./activity-http"
import { diagnostics } from "./diagnostics"
import type { FORWARDING_INFO, ForwardingService } from "./email-forwarding"

type HttpActivity =
  | ({ source: "bitwarden" } & ReturnType<typeof bitwardenHttpActivity>)
  | {
      source: "aliases"
      operation:
        | (typeof FORWARDING_INFO)[ForwardingService]["name"]
        | "Fastmail · session"
      method: "GET" | "POST"
    }
  | { source: "breach"; operation: "password.range"; method: "GET" }

type HttpFailure = "timeout" | "network" | "http" | "invalidResponse"

/** One local span per HTTP exchange. Never hand the journal fetch options or a Response. */
export function traceHttp(
  parentId: number | undefined,
  describe: () => HttpActivity,
) {
  if (!diagnostics.enabled) return
  const activity = describe()
  const span = diagnostics.begin({
    channel: "http",
    source: activity.source,
    operation: activity.operation,
    method: activity.method,
    ...(activity.source === "bitwarden" && { params: activity.params }),
    ...(parentId !== undefined && { parentId }),
  })
  if (!span) return
  const start = performance.now()
  let headers: { httpStatus: number; result: { headersMs: number } } | undefined
  return {
    headers(status: number) {
      headers = {
        httpStatus: status,
        result: { headersMs: Math.round(performance.now() - start) },
      }
    },
    finish(error?: HttpFailure) {
      span.finish(
        error
          ? { status: "error", error, ...headers }
          : { status: "ok", ...headers },
      )
    },
  }
}
