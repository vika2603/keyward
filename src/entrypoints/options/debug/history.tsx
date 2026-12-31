import * as Icons from "lucide-react"
import { memo, type RefObject, useLayoutEffect, useRef, useState } from "react"
import type { ProtocolRequest } from "@/background/api/debug"
import { notifyError } from "@/components/keyward/notify"
import { Button, ToolButton } from "@/components/ui/button"
import * as Collapsible from "@/components/ui/collapsible"
import {
  COPIED_FEEDBACK_MS,
  useTransientValue,
} from "@/hooks/use-transient-value"
import { isRecord } from "@/lib/guards"
import { HelperCapabilities } from "@/lib/providers/apple/helper-capabilities"
import { Cmd, QueryStatus } from "@/lib/providers/apple/protocol"
import { cn } from "@/lib/utils"
import { Compare } from "./compare"
import { previousExchange } from "./comparison"
import { labels } from "./messages"
import { templates } from "./request"
import { displayRequest, Json, RequestJson, waitSettings } from "./request-json"
import type { Entry, Protocol } from "./use-protocol"

const statusColors = {
  running: "text-brand-ink",
  sent: "text-success",
  success: "text-success",
  cancelled: "text-muted-foreground",
  error: "text-destructive",
}

function summary(entry: Entry) {
  const { request } = entry
  const time = new Date(entry.startedAt).toTimeString().slice(0, 8)
  const transport = labels()[request.kind]
  if (!("cmd" in request)) return { title: transport, detail: time }
  const method =
    request.kind === "rawQuery"
      ? request.qid
      : templates[request.kind].find((item) => item.cmd === request.cmd)?.name
  let site: string | undefined
  if (request.kind === "rawQuery" && request.url) {
    const differs =
      typeof request.body.URL === "string" && request.body.URL !== request.url
    site = differs ? `url ≠ body.URL · url = ${request.url}` : request.url
  }
  return {
    title: method ? `${request.cmd} · ${method}` : `cmd ${request.cmd}`,
    detail: [time, transport, site].filter(Boolean).join(" · "),
  }
}

// Keep the raw status and its meaning separate from transport success.
function responseTitle(entry: Entry) {
  const text = labels()
  if (entry.status !== "success" || !isRecord(entry.response))
    return text.response
  if (
    entry.request.kind === "rawPlain" &&
    entry.request.cmd === Cmd.Hello &&
    entry.response.cmd === Cmd.Hello
  ) {
    const { operatingSystem, automaticStrongPasswordSupport } =
      new HelperCapabilities(entry.response.capabilities)
    const parts = [text.response]
    if (operatingSystem) {
      const { name, majorVersion, minorVersion } = operatingSystem
      parts.push(
        `${name === "macos" ? "macOS" : name} ${majorVersion}.${minorVersion}`,
      )
    }
    if (automaticStrongPasswordSupport !== undefined)
      parts.push(`${text.strongPasswordFlag} ${automaticStrongPasswordSupport}`)
    return parts.join(" · ")
  }
  const code = entry.response.STATUS
  if (typeof code !== "number") return text.response
  const title = `${text.response} · STATUS ${code}`
  if (entry.request.kind !== "rawQuery") return title
  if (code === QueryStatus.NoResults) return `${title} · ${text.noResults}`
  if (code === QueryStatus.InvalidSession)
    return `${title} · ${text.invalidSession}`
  return title
}

const LogEntry = memo(function LogEntryView({
  entry,
  latest,
  previous,
}: {
  entry: Entry
  latest: boolean
  previous?: Entry
}) {
  const text = labels()
  const { request, status, durationMs } = entry
  const [expandedByUser, setExpanded] = useState<boolean>()
  const expanded = expandedByUser ?? latest
  const [copied, showCopied] = useTransientValue<true>(COPIED_FEEDBACK_MS)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(
          {
            ...entry,
            request: displayRequest(request),
            wait: waitSettings(request),
          },
          null,
          2,
        ),
      )
      showCopied(true)
    } catch (error) {
      notifyError(error)
    }
  }
  const { title, detail } = summary(entry)
  const copyLabel = copied ? text.copied : text.copy
  return (
    <Collapsible.Root
      open={expanded}
      onOpenChange={setExpanded}
      className={cn("border-b last:border-0", expanded && "bg-muted/25")}
    >
      <div className="flex min-w-0 items-center gap-1 pr-2">
        <Collapsible.Trigger className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-3 py-2.5 text-left text-sm outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <Icons.ChevronRight
            className={cn(
              "size-4 shrink-0 text-muted-foreground",
              expanded && "rotate-90",
            )}
          />
          <span className="shrink-0 font-mono text-xs text-muted-foreground">
            #{entry.sequence}
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate font-medium" title={title}>
              {title}
            </span>
            <span
              className="truncate text-xs text-muted-foreground tabular-nums"
              title={detail}
            >
              {detail}
            </span>
          </span>
          <span className="flex shrink-0 flex-col items-end gap-0.5 text-xs">
            <span
              role="status"
              className={cn("font-medium", statusColors[status])}
            >
              {text[status]}
            </span>
            {durationMs !== undefined && (
              <span className="text-muted-foreground tabular-nums">
                {durationMs} ms
              </span>
            )}
          </span>
        </Collapsible.Trigger>
        <ToolButton
          disabled={status === "running"}
          aria-label={copyLabel}
          title={copied ? copyLabel : text.sensitive}
          onClick={() => void copy()}
        >
          {copied ? <Icons.Check className="text-success" /> : <Icons.Copy />}
        </ToolButton>
      </div>
      <Collapsible.Content>
        <div className="divide-y border-t bg-canvas/60">
          {previous && status !== "running" && (
            <Compare key={previous.id} previous={previous} entry={entry} />
          )}
          {entry.status === "success" && (
            <Json title={responseTitle(entry)} value={entry.response} />
          )}
          {entry.status === "error" && (
            <Json title={text.error} value={entry.error} />
          )}
          {entry.status === "cancelled" && (
            <p className="px-4 py-3 text-xs text-muted-foreground">
              {text.cancelledHint}
            </p>
          )}
          <RequestJson title={text.request} request={request} />
        </div>
      </Collapsible.Content>
    </Collapsible.Root>
  )
})

export function History(
  props: Protocol & {
    titleRef: RefObject<HTMLHeadingElement | null>
    preview: ProtocolRequest | null
    previewing: boolean
    onTogglePreview: () => void
  },
) {
  const { entries, previewing } = props
  const text = labels()
  const recentId = entries[0]?.id
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (recentId || previewing) list.current?.scrollTo(0, 0)
  }, [recentId, previewing])
  return (
    <div className="flex min-h-0 min-w-0 flex-col border-t @min-[54rem]/page:border-t-0 @min-[54rem]/page:border-l">
      <div className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
        <h2
          ref={props.titleRef}
          tabIndex={-1}
          className="flex scroll-mt-28 items-center gap-2 text-sm font-semibold outline-none"
        >
          {previewing ? text.previewTitle : text.history}
          {!previewing && (
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">
              {entries.length}
            </span>
          )}
        </h2>
        <div className="flex items-center gap-1">
          {recentId && (
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={previewing}
              onClick={props.onTogglePreview}
              className="aria-pressed:bg-accent aria-pressed:text-brand-ink"
            >
              {previewing ? <Icons.History /> : <Icons.Eye />}
              {previewing ? text.history : text.preview}
            </Button>
          )}
          {!previewing && (
            <Button
              size="sm"
              variant="ghost"
              disabled={!!props.pending}
              onClick={props.clear}
            >
              <Icons.Trash2 />
              {text.clear}
            </Button>
          )}
        </div>
      </div>
      <div
        ref={list}
        className="max-h-[max(26rem,calc(100svh-16rem))] min-h-0 flex-1 overflow-y-auto @min-[54rem]/page:max-h-none"
      >
        {previewing && (
          <section aria-label={text.previewTitle}>
            {props.preview ? (
              <RequestJson
                title={text[props.preview.kind]}
                request={props.preview}
              />
            ) : (
              <p className="p-3 text-sm text-muted-foreground">
                {text.invalidPreview}
              </p>
            )}
          </section>
        )}
        <div hidden={previewing}>
          {entries.map((entry, index) => (
            <LogEntry
              key={entry.id}
              entry={entry}
              latest={index === 0}
              previous={previousExchange(entries, index)}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
