import type { LogEntry } from "@/lib/diagnostics"
import { currentLanguage } from "@/lib/i18n"
import { activityLabels } from "./activity-labels"
import { activitySummary, activityTime } from "./activity-lines"

function comparable(entry: LogEntry) {
  const values = new Map<string, string>()
  for (const key of ["status", "httpStatus", "error", "durationMs"] as const) {
    const value = entry[key]
    if (value !== undefined) values.set(key, String(value))
  }
  for (const group of ["params", "result"] as const) {
    for (const [key, value] of Object.entries(entry[group] ?? {})) {
      if (value !== undefined)
        values.set(`${group}.${key}`, JSON.stringify(value))
    }
  }
  return values
}

export function ActivityCompare(props: {
  previous: LogEntry
  entry: LogEntry
}) {
  const text = activityLabels()
  const before = comparable(props.previous)
  const after = comparable(props.entry)
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter(
    (key) => before.get(key) !== after.get(key),
  )
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,0.85fr)_minmax(0,1fr)_minmax(0,1fr)] gap-x-4 gap-y-1.5 px-4 py-3 font-mono text-xs [overflow-wrap:anywhere]">
      <span />
      {[props.previous, props.entry].map((item) => (
        <div
          key={item.id}
          className="flex flex-wrap gap-x-2 font-sans font-medium"
        >
          <span>
            {item === props.previous ? text.previousCall : text.currentCall} #
            {item.id}
          </span>
          <time className="text-muted-foreground">
            {activityTime(item.startedAt)}
          </time>
          <span className="basis-full">
            {activitySummary(item, currentLanguage())}
          </span>
        </div>
      ))}
      {changed.map((key) => (
        <div key={key} className="contents">
          <span className="text-muted-foreground">{key}</span>
          <span>{before.get(key) ?? "—"}</span>
          <span className="text-brand-ink">{after.get(key) ?? "—"}</span>
        </div>
      ))}
      {!changed.length && (
        <p className="col-span-full py-2 font-sans text-muted-foreground">
          {text.noChanges}
        </p>
      )}
    </div>
  )
}
