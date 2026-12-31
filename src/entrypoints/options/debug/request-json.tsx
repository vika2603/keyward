import { ArrowDownLeftIcon, ArrowUpRightIcon } from "lucide-react"
import { useMemo } from "react"
import { cn } from "@/lib/utils"
import { FieldHelp } from "../field-help"
import { JsonCode } from "../json-code"
import { labels } from "./messages"
import type { Entry } from "./use-protocol"

export function Json(props: {
  title: string
  value: unknown
  outbound?: boolean
  note?: string
  showHelp?: boolean
}) {
  const { outbound = false } = props
  const Direction = outbound ? ArrowUpRightIcon : ArrowDownLeftIcon
  return (
    <div className={cn("min-w-0 px-3 py-2.5", !outbound && "bg-card")}>
      <h3 className="mb-2 flex flex-wrap items-center gap-1.5 text-xs font-semibold">
        <Direction
          className={cn(
            "size-3.5",
            outbound ? "text-brand-ink" : "text-sky-700 dark:text-sky-300",
          )}
        />
        {props.title}
        {props.showHelp && (
          <FieldHelp name={labels().delivery} hint={labels().deliveryHelp} />
        )}
        {props.note && (
          <span className="ml-auto font-normal text-muted-foreground tabular-nums">
            {props.note}
          </span>
        )}
      </h3>
      <pre className="font-mono text-[13px] leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">
        <JsonCode
          value={props.value}
          direction={outbound ? "request" : "response"}
        />
      </pre>
    </div>
  )
}

// The helper never sees the debug transport name or wait settings.
export function displayRequest(request: Entry["request"]) {
  if (!("cmd" in request)) return request
  if (request.kind === "rawQuery") {
    const { cmd, qid, url, body } = request
    return { cmd, qid, url, body }
  }
  return { cmd: request.cmd, ...request.message }
}

export function waitSettings(request: Entry["request"]) {
  if (!("timeoutMs" in request)) return undefined
  return {
    timeoutMs: request.timeoutMs,
    replyCmd: request.replyCmd ?? request.cmd,
  }
}

function requestNote(request: Entry["request"]) {
  const wait = waitSettings(request)
  if (!wait) return
  const text = labels()
  return [
    request.kind === "rawQuery" && text.beforeEncryption,
    `${text.replyLabel} ${wait.replyCmd}`,
    `${text.timeoutLabel} ${wait.timeoutMs} ms`,
  ]
    .filter(Boolean)
    .join(" · ")
}

/** Preview and history show the same logical request, before session framing. */
export function RequestJson(props: {
  request: Entry["request"]
  title: string
}) {
  const value = useMemo(() => displayRequest(props.request), [props.request])
  return (
    <Json
      title={props.title}
      note={requestNote(props.request)}
      value={value}
      showHelp={props.request.kind === "rawQuery"}
      outbound
    />
  )
}
