import { dequal } from "dequal/lite"
import { logLevel } from "@/lib/activity-log"
import type { LogEntry } from "@/lib/diagnostics"

/** Nearest-rank percentiles over completed calls, computed only on demand. */
export function timings(entries: readonly LogEntry[]) {
  const groups = new Map<
    string,
    {
      channel: LogEntry["channel"]
      source: string
      operation: string
      method?: string
      times: number[]
      errors: number
    }
  >()
  for (const entry of entries) {
    const { channel, source, operation, method, durationMs } = entry
    if (
      durationMs === undefined ||
      !Number.isFinite(durationMs) ||
      durationMs < 0
    )
      continue
    const key = JSON.stringify([channel, source, operation, method])
    let group = groups.get(key)
    if (!group) {
      group = { channel, source, operation, method, times: [], errors: 0 }
      groups.set(key, group)
    }
    group.times.push(durationMs)
    if (logLevel(entry) === "ERROR") group.errors++
  }
  return Array.from(groups, ([key, { times, ...group }]) => {
    times.sort((a, b) => a - b)
    const count = times.length
    const rank = (fraction: number) =>
      times[Math.ceil(count * fraction) - 1] ?? 0
    return {
      key,
      ...group,
      count,
      p50: rank(0.5),
      p95: rank(0.95),
      max: rank(1),
    }
  }).sort((a, b) => b.p95 - a.p95 || b.max - a.max || b.count - a.count)
}

/** Fold only adjacent, equivalent events and background checks on the displayed page.
 * Preserve different outcomes, request families, selected rows and the raw export. */
export function foldRepeats(entries: readonly LogEntry[], selected?: number) {
  const groups: { entry: LogEntry; count: number }[] = []
  for (const entry of entries) {
    const last = groups.at(-1)
    if (
      last &&
      last.entry.id !== selected &&
      entry.id !== selected &&
      repeats(last.entry, entry)
    )
      last.count++
    else groups.push({ entry, count: 1 })
  }
  return groups
}

function repeats(a: LogEntry, b: LogEntry) {
  if (a.status !== b.status) return false
  const level = logLevel(a)
  if (
    a.status !== "event" &&
    !(a.status === "ok" && (level === "TRACE" || level === "DEBUG"))
  )
    return false
  if (level === "WARN" || level === "ERROR" || level !== logLevel(b))
    return false
  const {
    id: _a,
    traceId: _atrace,
    spanId: _aspan,
    startedAt: _at,
    durationMs: _ad,
    ...left
  } = a
  const {
    id: _b,
    traceId: _btrace,
    spanId: _bspan,
    startedAt: _bt,
    durationMs: _bd,
    ...right
  } = b
  return dequal(left, right)
}
