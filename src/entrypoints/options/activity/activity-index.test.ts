import { expect, it } from "vitest"
import type { LogEntry } from "@/lib/diagnostics"
import { ActivityIndex } from "./activity-index"
import { foldRepeats, timings } from "./activity-summary"
import { mergeActivity } from "./use-activity"

const root: LogEntry = {
  id: 1,
  startedAt: 0,
  channel: "runtime",
  source: "popup",
  operation: "popup.state",
  status: "pending",
}
const match: LogEntry = {
  ...root,
  id: 2,
  parentId: 1,
  channel: "match",
  operation: "vault.match",
}
const lookup: LogEntry = {
  ...match,
  id: 4,
  parentId: 2,
  operation: "vault.lookup",
  status: "ok",
}
const unrelated: LogEntry = { ...root, id: 3, status: "error" }
const snapshot = {
  limitMb: 5,
  bytesUsed: 500,
  entries: [lookup, unrelated, match, root],
  recording: true,
  dropped: 0,
}

it("finds the same ordered family from any depth without including concurrent operations", () => {
  const index = new ActivityIndex(snapshot.entries)
  expect(index.select({ query: "", channel: "all" }).errors).toBe(1)
  for (const id of [1, 2, 4])
    expect(index.chain(id)).toEqual([root, match, lookup])
  expect(index.chain(3)).toBeUndefined()
})

it("inserts late outcomes at their original positions even before the previous oldest row", () => {
  const early = { ...snapshot, entries: [lookup, match] }
  const late = mergeActivity(early, {
    ...snapshot,
    oldestId: 1,
    entries: [unrelated, root],
  })
  expect(late.entries).toEqual(snapshot.entries)
})

it("merges completions, evictions and appends, and accepts a full clear or fresh connection", () => {
  const done = { ...match, status: "ok" as const }
  const newest = { ...root, id: 5 }
  const merged = mergeActivity(snapshot, {
    ...snapshot,
    recording: true,
    dropped: 1,
    oldestId: 2,
    entries: [newest, done],
  })
  expect(merged.entries).toEqual([newest, lookup, unrelated, done])
  expect(
    mergeActivity(merged, { ...snapshot, bytesUsed: 0, entries: [] }).entries,
  ).toEqual([])
  expect(mergeActivity(merged, snapshot)).toEqual(snapshot)
})

it("counts warnings and errors after phrase, channel and duration filters but before severity", () => {
  const warning: LogEntry = {
    ...match,
    status: "ok",
    durationMs: 250,
    params: { query: "blue sky" },
    result: { queried: 0 },
  }
  const error: LogEntry = {
    ...warning,
    id: 3,
    status: "error",
    durationMs: 251,
  }
  const index = new ActivityIndex([
    { ...error, id: 6, channel: "runtime" },
    { ...error, id: 5, params: { query: "blue cloudy sky" } },
    { ...warning, id: 4, durationMs: undefined },
    error,
    warning,
  ])
  expect(
    index.select({
      query: '"Blue sky" >=250ms',
      channel: "match",
      severity: "WARN",
    }),
  ).toEqual({ matches: [warning], warnings: 1, errors: 1 })
  expect(
    index.select({
      query: '"blue sky" >250ms',
      channel: "match",
      severity: "ERROR",
    }),
  ).toEqual({ matches: [error], warnings: 0, errors: 1 })
})

it("compares a filtered failure with the last completed call for the same target", () => {
  const success: LogEntry = {
    ...root,
    channel: "http",
    source: "bitwarden",
    operation: "vault.sync",
    method: "GET",
    status: "ok",
    httpStatus: 200,
  }
  const failure: LogEntry = {
    ...success,
    id: 5,
    status: "error",
    httpStatus: 500,
  }
  const index = new ActivityIndex([
    failure,
    { ...success, id: 4, status: "pending" },
    { ...success, id: 3, method: "POST" },
    { ...success, id: 2, operation: "vault.revisionDate" },
    success,
  ])
  const filtered = index.select({
    query: "vault.sync",
    channel: "http",
    severity: "ERROR",
  })
  expect(filtered.matches).toEqual([failure])
  expect(index.previous(failure)).toBe(success)
})

it("points through an active filter to a concrete child failure before other warnings", () => {
  const parent = { ...root, status: "ok" as const }
  const merged = { ...lookup, result: { portCollisions: 1, duplicates: 1 } }
  const failed: LogEntry = {
    ...lookup,
    id: 5,
    parentId: 4,
    status: "error",
    error: "timeout",
  }
  const index = new ActivityIndex([failed, merged, unrelated, match, parent])
  expect(
    index.select({ query: "popup.state", channel: "runtime" }).matches,
  ).toEqual([parent, unrelated])
  expect(index.finding(parent)).toBe(failed)
  expect(index.finding(unrelated)).toBeUndefined()
  expect(index.finding(merged)).toBeUndefined()
  expect(new ActivityIndex([merged, match, parent]).finding(parent)).toBe(
    merged,
  )
})

it("combines exact fields and duration with any member of a request chain", () => {
  const failure: LogEntry = {
    ...lookup,
    source: "bitwarden",
    channel: "http",
    operation: "vault.sync",
    status: "error",
    method: "GET",
    httpStatus: 503,
    durationMs: 301,
  }
  const similar = {
    ...failure,
    id: 5,
    httpStatus: 500,
    operation: "vault.syncAll",
  }
  const index = new ActivityIndex([
    { ...failure, id: 6, parentId: 3 },
    similar,
    failure,
    unrelated,
    match,
    root,
  ])
  const find = (query: string) =>
    index.select({ query, channel: "all" }).matches
  expect(
    find("HTTP:5xx #2 >250ms source:Bitwarden level:error method:get"),
  ).toEqual([failure, similar])
  expect(find("#1 http:503")).toEqual([failure])
  expect(find("op:vault.sync #4")).toEqual([failure])
  expect(find("#4 status:pending")).toEqual([root, match])
  expect(find("#1 http:4xx")).toEqual([])
  expect(find("#1 #3")).toEqual([])
  expect(find('"#4"')).toEqual([failure])
  expect(find('"status:pending"')).toEqual([])
})

it("keeps the row array when only recording or storage state changes", () => {
  const stopped = mergeActivity(snapshot, {
    ...snapshot,
    recording: false,
    oldestId: 1,
    entries: [],
  })
  expect(stopped.recording).toBe(false)
  expect(stopped.entries).toBe(snapshot.entries)
})

it("keeps distinct request families, failures and selected entries visible when folding", () => {
  const row: LogEntry = {
    ...lookup,
    status: "event",
    operation: "sync.unchanged",
    level: "DEBUG",
  }
  const rows = [1, 2, 3, 4, 5, 6, 7].map((id) => ({
    ...row,
    id,
    startedAt: id,
  }))
  const groups = foldRepeats(
    [
      ...rows.slice(0, 4),
      { ...row, id: 5, parentId: 17 },
      { ...row, id: 6, level: "WARN" },
      { ...row, id: 7, level: "WARN" },
    ],
    3,
  )
  expect(groups.map((group) => group.count)).toEqual([2, 1, 1, 1, 1, 1])
  expect(rows).toHaveLength(7)
})

it("ranks operations by P95, counts failures and drills into a name with spaces", () => {
  const sample: LogEntry = {
    ...lookup,
    channel: "http",
    source: "aliases",
    method: "GET",
    operation: "Fastmail · session",
  }
  const entries = Array.from({ length: 20 }, (_, index) => ({
    ...sample,
    durationMs: index + 1,
    id: index + 1,
  }))
  const failed = {
    ...sample,
    method: "POST",
    status: "error" as const,
    durationMs: 900,
    id: 21,
  }
  const all = [failed, ...entries.toReversed(), root]
  expect(timings(all)).toMatchObject([
    { method: "POST", p50: 900, p95: 900, max: 900, errors: 1, count: 1 },
    { method: "GET", p50: 10, p95: 19, max: 20, errors: 0, count: 20 },
  ])
  expect(
    new ActivityIndex(all).select({
      query: 'op:"Fastmail · session" method:post',
      channel: "http",
    }).matches,
  ).toEqual([failed])
})

it("selects a local OpenTelemetry trace or span without conflating sibling calls", () => {
  const traceId = "a".repeat(32)
  const first = { ...root, traceId, spanId: "b".repeat(16) }
  const second = { ...match, traceId, spanId: "c".repeat(16) }
  const other = {
    ...unrelated,
    traceId: "d".repeat(32),
    spanId: "e".repeat(16),
  }
  const index = new ActivityIndex([other, second, first])
  expect(
    index.select({ query: `trace:${traceId}`, channel: "all" }).matches,
  ).toEqual([first, second])
  expect(
    index.select({ query: `span:${second.spanId}`, channel: "all" }).matches,
  ).toEqual([second])
})
