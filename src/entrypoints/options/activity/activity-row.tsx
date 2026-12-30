import { BracesIcon, ChevronUpIcon, CopyIcon } from "lucide-react"
import { type KeyboardEvent, useLayoutEffect, useMemo, useRef } from "react"
import { Button } from "@/components/ui/button"
import { currentLanguage } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import {
  ActivityInspector,
  activityFields,
  type InspectorProps,
} from "./activity-inspector"
import { activityLabels } from "./activity-labels"
import {
  activityMessage,
  activityTime,
  findingLabel,
  logLevel,
} from "./activity-lines"

const colors = {
  TRACE: "text-muted-foreground",
  DEBUG: "text-violet-700 dark:text-violet-300",
  INFO: "text-sky-700 dark:text-sky-300",
  WARN: "text-amber-800 dark:text-amber-300",
  ERROR: "text-destructive",
}

export function ActivityRow({
  expanded,
  repeats,
  verbose,
  newestFirst,
  ...inspector
}: InspectorProps & {
  expanded: boolean
  repeats: number
  verbose: boolean
  newestFirst: boolean
}) {
  const { entry, toggle, finding, chain } = inspector
  const text = activityLabels()
  const fields = useMemo(() => activityFields(entry, chain), [entry, chain])
  const { hasFields } = fields
  const row = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (expanded)
      row.current?.scrollIntoView({ block: newestFirst ? "center" : "nearest" })
  }, [expanded, newestFirst])
  const level = logLevel(entry)
  const message = activityMessage(entry, currentLanguage(), verbose)

  function navigate(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Escape" && expanded) {
      event.preventDefault()
      toggle()
      return
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
    const adjacent =
      event.key === "ArrowDown"
        ? row.current?.nextElementSibling
        : row.current?.previousElementSibling
    const next = adjacent?.querySelector<HTMLButtonElement>(
      "[data-activity-trigger]",
    )
    if (!next) return
    event.preventDefault()
    const inspect = expanded && next.hasAttribute("data-activity-row")
    next.focus({ preventScroll: inspect })
    if (inspect) next.click()
  }

  const lineClass = cn(
    "block w-full min-w-0 select-text px-3 py-0.5 text-left font-mono text-xs leading-[1.55] [overflow-wrap:anywhere] @min-[36rem]/log:grid @min-[36rem]/log:grid-cols-[13ch_6ch_minmax(0,1fr)_9ch] @min-[36rem]/log:items-baseline hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    expanded && "bg-accent/75 pl-2.5 hover:bg-accent",
    level === "ERROR" && "bg-destructive/5",
    level === "WARN" && "bg-amber-500/5",
  )
  const line = (
    <>
      <time
        dateTime={new Date(entry.startedAt).toISOString()}
        className="text-muted-foreground"
      >
        {activityTime(entry.startedAt)}
      </time>{" "}
      <span className={cn("inline-block w-[5ch] font-semibold", colors[level])}>
        {level}
      </span>{" "}
      <span className="min-w-0">
        <span className="text-muted-foreground">
          [{entry.source}/{entry.channel === "http" ? "HTTP" : entry.channel}]
        </span>{" "}
        <span className="font-semibold text-foreground">
          {entry.method && `${entry.method} `}
          {entry.operation}
        </span>{" "}
        <span className="text-muted-foreground">#{entry.id} · </span>
        {repeats > 1 && (
          <span className="mr-1 rounded bg-accent px-1 font-semibold text-brand-ink">
            ×{repeats}
          </span>
        )}
        <span className="whitespace-normal text-foreground/85">{message}</span>
        {finding && (
          <span className={cn("ml-2 font-medium", colors[logLevel(finding)])}>
            ↳ #{finding.id} {findingLabel(finding, currentLanguage())}
          </span>
        )}
      </span>
      {entry.durationMs !== undefined && (
        <span className="ml-2 whitespace-nowrap text-right text-muted-foreground">
          {entry.durationMs} ms
        </span>
      )}
    </>
  )
  return (
    <div
      ref={row}
      className={cn("min-w-0", expanded && "border-l-2 border-brand")}
    >
      {hasFields ? (
        <button
          ref={button}
          type="button"
          data-activity-trigger=""
          data-activity-row={entry.id}
          data-level={level}
          onKeyDown={navigate}
          aria-expanded={expanded}
          onClick={() => {
            const selection = window.getSelection()
            if (
              !row.current ||
              !selection?.containsNode(row.current, true) ||
              selection.isCollapsed
            )
              toggle()
          }}
          className={cn(lineClass, "cursor-pointer")}
        >
          {line}
        </button>
      ) : (
        <div className="group/line relative hover:bg-muted/70 focus-within:bg-muted/70">
          <div
            className={cn(
              lineClass,
              "cursor-text pr-16 @min-[36rem]/log:pr-3",
              entry.durationMs !== undefined && "@min-[36rem]/log:pr-16",
            )}
            data-activity-row={entry.id}
            data-level={level}
          >
            {line}
          </div>
          <div
            className={cn(
              "absolute top-0 right-2 flex items-center text-muted-foreground",
              !expanded &&
                "[@media(hover:hover)]:opacity-0 group-hover/line:opacity-100 group-focus-within/line:opacity-100",
            )}
          >
            <Button
              ref={button}
              data-activity-trigger=""
              size="icon-xs"
              variant="ghost"
              className="h-5.5"
              onClick={toggle}
              onKeyDown={navigate}
              aria-label={expanded ? text.collapse : text.viewJson}
              title={expanded ? text.collapse : text.viewJson}
              aria-expanded={expanded}
            >
              {expanded ? <ChevronUpIcon /> : <BracesIcon />}
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              className="h-5.5"
              onClick={inspector.copyRow}
              title={text.copyRow}
              aria-label={text.copyRow}
            >
              <CopyIcon />
            </Button>
          </div>
        </div>
      )}
      {expanded && (
        <ActivityInspector
          {...inspector}
          fields={fields}
          toggle={() => {
            button.current?.focus({ preventScroll: true })
            toggle()
          }}
        />
      )}
    </div>
  )
}
