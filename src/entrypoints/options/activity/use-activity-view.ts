import {
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import type { ActivitySnapshot, LogEntry } from "@/lib/diagnostics"
import { currentLanguage } from "@/lib/i18n"
import { type ActivityFilter, ActivityIndex } from "./activity-index"
import { PAGE_SIZE } from "./activity-pager"

const all: ActivityFilter = { query: "", channel: "all" }
const empty: LogEntry[] = []

interface Location {
  filter: ActivityFilter
  // Page zero always holds the most recent 100 entries, in either direction.
  page: number
  selected?: number
}

const latest: Location = { filter: all, page: 0 }

export function activityWindow(
  total: number,
  page: number,
  newestFirst: boolean,
) {
  const pages = Math.ceil(total / PAGE_SIZE)
  const current = Math.min(page, Math.max(0, pages - 1))
  const offset = current * PAGE_SIZE
  const size = Math.min(PAGE_SIZE, total - offset)
  const start = newestFirst ? offset : total - offset - size
  return { start, end: start + size, page: current, pages }
}

interface Hold {
  snapshot: ActivitySnapshot
  manual: boolean
}

function atLatest(list: HTMLElement, newestFirst: boolean) {
  const distance = newestFirst
    ? list.scrollTop
    : list.scrollHeight - list.clientHeight - list.scrollTop
  // scrollTop is fractional at non-integral zoom levels.
  return distance <= 2
}

/** A manual pause takes precedence over the automatic hold while browsing history. */
export function useActivityView(snapshot?: ActivitySnapshot) {
  const [hold, setHold] = useState<Hold>()
  const [newestFirst, setNewestFirst] = useState(false)
  const [location, setLocation] = useState<Location>(latest)
  const [origin, setOrigin] = useState<{
    location: Location
    scrollTop: number
    newestFirst: boolean
  }>()
  const viewport = useRef<HTMLElement>(null)
  const restoreTop = useRef<number | "latest" | undefined>(undefined)
  const previousLimit = useRef(snapshot?.limitMb)
  const hadEntries = useRef(false)
  const recording = !!snapshot?.recording
  const frozen = recording ? hold?.snapshot : undefined
  const paused = recording && !!hold?.manual
  const { filter, selected } = location
  const entries = frozen?.entries ?? snapshot?.entries ?? empty
  const index = useMemo(() => new ActivityIndex(entries), [entries])
  const language = currentLanguage()
  const selection = useMemo(
    () => index.select(filter, language),
    [index, filter, language],
  )
  const matches = useMemo(
    () => (newestFirst ? selection.matches.toReversed() : selection.matches),
    [selection, newestFirst],
  )
  const range = activityWindow(matches.length, location.page, newestFirst)
  const visible = matches.slice(range.start, range.end)
  const expanded =
    selected === undefined
      ? undefined
      : visible.find((item) => item.id === selected)
  const browsing = range.page > 0 || !!expanded
  const hasRows = visible.length > 0
  const arrived =
    frozen && snapshot
      ? Math.max(
          0,
          snapshot.entries.length +
            snapshot.dropped -
            frozen.entries.length -
            frozen.dropped,
        )
      : 0
  const pending = useMemo(
    () => frozen?.entries.filter((row) => row.status === "pending") ?? [],
    [frozen],
  )
  const updated = useMemo(() => {
    if (!pending.length || !snapshot) return 0
    const live = new Set(snapshot.entries)
    return pending.filter((row) => !live.has(row)).length
  }, [pending, snapshot])

  useLayoutEffect(() => {
    const limit = previousLimit.current
    previousLimit.current = snapshot?.limitMb
    // Settings updates can publish another empty snapshot while a filter is ready for the next request.
    const cleared = hadEntries.current && !snapshot?.entries.length
    hadEntries.current = !!snapshot?.entries.length
    if (!snapshot || cleared || (limit && snapshot.limitMb < limit)) {
      setOrigin(undefined)
      setLocation(latest)
      setHold(undefined)
    } else if (!snapshot.recording) setHold(undefined)
  }, [snapshot])

  function freeze(manual: boolean) {
    if (!snapshot?.recording || paused || (frozen && !manual)) return
    setHold({ snapshot: frozen ?? snapshot, manual })
  }

  const detectPosition = useEffectEvent((list: HTMLElement) => {
    if (atLatest(list, newestFirst)) {
      if (frozen) setHold(undefined)
    } else freeze(false)
  })

  useLayoutEffect(() => {
    const list = viewport.current
    const top = restoreTop.current
    if (!list || top === undefined) return
    if (top === "latest") list.scrollTop = newestFirst ? 0 : list.scrollHeight
    else list.scrollTop = top
    restoreTop.current = undefined
  })

  // A scroll is user navigation. A size change (wrapping, zoom, more rows) should
  // keep the live edge pinned, or release an automatic hold if everything now fits.
  const follow = !frozen
  useLayoutEffect(() => {
    const list = viewport.current
    if (!list || !hasRows || paused || browsing) return
    const position = () => {
      if (follow) list.scrollTop = newestFirst ? 0 : list.scrollHeight
      else detectPosition(list)
    }
    position()
    if (!recording) return
    const scroll = () => detectPosition(list)
    const resize = new ResizeObserver(position)
    resize.observe(list)
    if (list.firstElementChild) resize.observe(list.firstElementChild)
    list.addEventListener("scroll", scroll)
    return () => {
      resize.disconnect()
      list.removeEventListener("scroll", scroll)
    }
  }, [recording, hasRows, paused, browsing, newestFirst, follow])

  function resume() {
    setHold(undefined)
    setOrigin(undefined)
    setLocation({ ...latest, filter: origin?.location.filter ?? filter })
    restoreTop.current = undefined
  }

  function changeFilter(update: Partial<ActivityFilter>) {
    if (!paused) setHold(undefined)
    setOrigin(undefined)
    setLocation({ ...latest, filter: { ...filter, ...update } })
    restoreTop.current = "latest"
  }

  function reset() {
    changeFilter({ ...all, severity: undefined })
  }

  function page(direction: 1 | -1) {
    freeze(false)
    restoreTop.current = 0
    setLocation({
      filter,
      page: range.page + (newestFirst ? direction : -direction),
    })
  }

  function toggle(id: number) {
    freeze(false)
    setLocation({ ...location, selected: id === selected ? undefined : id })
  }

  function related(id: number, select?: number) {
    const group = index.chain(id)
    if (!group?.length) return
    if (!origin)
      setOrigin({
        location,
        scrollTop: viewport.current?.scrollTop ?? 0,
        newestFirst,
      })
    const target = select ?? selected
    const position = group.findIndex((item) => item.id === target)
    setLocation({
      filter: { ...all, query: `#${group[0]?.id}` },
      selected: target,
      page:
        position >= 0
          ? Math.floor((group.length - 1 - position) / PAGE_SIZE)
          : 0,
    })
  }

  function back() {
    if (!origin) return
    if (origin.newestFirst === newestFirst)
      restoreTop.current = origin.scrollTop
    setLocation(origin.location)
    setOrigin(undefined)
  }

  return {
    ...selection,
    matches,
    entries,
    filter,
    selected,
    range,
    visible,
    frozen: !!frozen,
    showLatest:
      !paused &&
      (range.page > 0 ||
        (!!frozen && (!expanded || arrived > 0 || updated > 0))),
    viewport,
    arrived,
    updated,
    newestFirst,
    dropped: frozen?.dropped ?? snapshot?.dropped ?? 0,
    paused,
    inChain: !!origin,
    canReset: !!filter.query || filter.channel !== "all" || !!filter.severity,
    finding: (entry: LogEntry) => (origin ? undefined : index.finding(entry)),
    chain: expanded && index.chain(expanded.id),
    previous: expanded && index.previous(expanded),
    pause: () => freeze(true),
    resume,
    changeFilter,
    reset,
    page,
    toggle,
    related,
    back,
    reverse() {
      const list = viewport.current
      if (list && !expanded)
        restoreTop.current =
          list.scrollHeight - list.clientHeight - list.scrollTop
      setNewestFirst(!newestFirst)
    },
  }
}

export type ActivityView = ReturnType<typeof useActivityView>
