import type { Activity, LogEntry } from "@/lib/diagnostics"
import { currentLanguage, type Language } from "@/lib/i18n"
import { activityLabels } from "./activity-labels"
import { activityLine, logLevel } from "./activity-lines"

export interface ActivityFilter {
  query: string
  channel: Activity["channel"] | "all"
  severity?: "WARN" | "ERROR"
}

const terms = new WeakMap<LogEntry, { language: Language; text: string }>()

function searchable(entry: LogEntry, language: Language) {
  const cached = terms.get(entry)
  if (cached?.language === language) return cached.text
  const labels = activityLabels()
  const text = [
    activityLine(entry, language),
    labels[entry.channel],
    labels[entry.status],
    entry.status,
    JSON.stringify(entry.matchedLogins),
  ]
    .join(" ")
    .toLowerCase()
  terms.set(entry, { language, text })
  return text
}

type Condition = (entry: LogEntry) => boolean

function fieldCondition(term: string): Condition | undefined {
  const duration = /^(>=|>)(\d+(?:\.\d+)?)ms$/.exec(term)
  if (duration) {
    const limit = Number(duration[2])
    return ({ durationMs }) =>
      durationMs !== undefined &&
      (duration[1] === ">" ? durationMs > limit : durationMs >= limit)
  }
  const http = /^http:([1-5])(xx|\d{2})$/.exec(term)
  if (http) {
    const code = Number(http[1]) * 100
    if (http[2] === "xx")
      return ({ httpStatus }) =>
        httpStatus !== undefined &&
        httpStatus >= code &&
        httpStatus < code + 100
    const exact = code + Number(http[2])
    return ({ httpStatus }) => httpStatus === exact
  }
  const [field, value, extra] = term.split(":", 3)
  if (!value || extra !== undefined) return
  switch (field) {
    case "trace":
      return (entry) => entry.traceId === value
    case "span":
      return (entry) => entry.spanId === value
    case "source":
      return (entry) => entry.source.toLowerCase() === value
    case "op": {
      const op = value.replace(/^"(.+)"$/, "$1")
      return (entry) => entry.operation.toLowerCase() === op
    }
    case "method":
      return (entry) => entry.method?.toLowerCase() === value
    case "status":
      return (entry) => entry.status === value
    case "level":
      return (entry) => logLevel(entry).toLowerCase() === value
    default:
      return undefined
  }
}

/** IDs follow request start order, so a parent always precedes its children in a forward pass. */
export class ActivityIndex {
  private readonly roots = new Map<number, number>()
  private readonly groups = new Map<number, LogEntry[]>()
  private readonly ordered: LogEntry[]

  constructor(entries: readonly LogEntry[]) {
    this.ordered = entries.toReversed()
    for (const entry of this.ordered) {
      if (entry.parentId === undefined) continue
      const root = this.roots.get(entry.parentId) ?? entry.parentId
      this.roots.set(entry.id, root)
      const group = this.groups.get(root)
      if (group) group.push(entry)
      else this.groups.set(root, [entry])
    }
    for (const entry of entries) this.groups.get(entry.id)?.unshift(entry)
  }

  chain(id: number) {
    return this.groups.get(this.roots.get(id) ?? id)
  }

  /** Point from the initiating request to evidence in its descendants, even across filters. */
  finding(entry: LogEntry) {
    if (entry.parentId !== undefined) return
    const chain = this.groups.get(entry.id)
    if (!chain) return
    return (
      chain.findLast((item) => item !== entry && logLevel(item) === "ERROR") ??
      chain.findLast((item) => item !== entry && logLevel(item) === "WARN") ??
      chain.find(
        (item) =>
          item.result?.duplicates ||
          item.result?.siteFiltered ||
          item.result?.siteQuery === false,
      )
    )
  }

  select(
    { query, channel, severity }: ActivityFilter,
    language = currentLanguage(),
  ) {
    // Narrow the request chain and check exact fields before formatting any
    // rows for full-text search. Quoted terms always stay literal.
    let source = this.ordered
    const tests: Condition[] = []
    const phrases: string[] = []
    for (const term of query.toLowerCase().match(/(?:op:)?"[^"]+"|\S+/g) ??
      []) {
      if (/^#\d+$/.test(term)) {
        const id = Number(term.slice(1))
        const group = this.chain(id)
        if (!group) tests.push((entry) => entry.id === id)
        else if (source === this.ordered) source = group
        else if (source !== group) source = []
        continue
      }
      const test = fieldCondition(term)
      if (test) tests.push(test)
      else phrases.push(term.replace(/^"(.+)"$/, "$1"))
    }
    let errors = 0
    let warnings = 0
    const matches = source.filter((entry) => {
      if (channel !== "all" && entry.channel !== channel) return false
      for (const test of tests) if (!test(entry)) return false
      if (phrases.length) {
        const text = searchable(entry, language)
        for (const phrase of phrases) if (!text.includes(phrase)) return false
      }
      const level = logLevel(entry)
      if (level === "ERROR") errors++
      if (level === "WARN") warnings++
      return !severity || level === severity
    })
    return { matches, errors, warnings }
  }

  /** Compare like calls, including the last success hidden by an error-only filter. */
  previous(entry: LogEntry) {
    if (entry.status === "event") return
    const position = this.ordered.indexOf(entry)
    for (let index = position - 1; index >= 0; index--) {
      const item = this.ordered[index]
      if (!item || (item.status !== "ok" && item.status !== "error")) continue
      if (
        item.operation === entry.operation &&
        item.channel === entry.channel &&
        item.source === entry.source &&
        item.host === entry.host &&
        item.method === entry.method &&
        item.cmd === entry.cmd &&
        item.params?.cmd === entry.params?.cmd &&
        item.params?.kind === entry.params?.kind &&
        !!item.params?.passive === !!entry.params?.passive &&
        !!item.params?.pageOnly === !!entry.params?.pageOnly &&
        !!item.params?.statusOnly === !!entry.params?.statusOnly &&
        item.result?.siteQuery === entry.result?.siteQuery &&
        (entry.operation !== "vault.search" ||
          entry.parentId !== item.parentId) &&
        (entry.operation !== "vault.lookup" || entry.parentId !== item.parentId)
      )
        return item
    }
    return undefined
  }
}
