import { useEffect, useRef, useState } from "react"
import {
  ACTIVITY_PORT,
  type ActivityCommand,
  type ActivitySnapshot,
  type ActivityUpdate,
} from "@/lib/diagnostics"

/** Rows are immutable and arrive newest first, including completions of older requests. */
export function mergeActivity(
  previous: ActivitySnapshot | undefined,
  update: ActivityUpdate,
): ActivitySnapshot {
  const { oldestId, entries, ...state } = update
  if (!previous || oldestId === undefined) return { ...state, entries }
  if (!entries.length && previous.entries.at(-1)?.id === oldestId)
    return { ...state, entries: previous.entries }
  // A request first admitted on completion may predate rows already on screen.
  const next = []
  const changed = entries.values()
  let row = changed.next().value
  for (const entry of previous.entries) {
    if (entry.id < oldestId) break
    while (row && row.id > entry.id) {
      next.push(row)
      row = changed.next().value
    }
    if (row?.id === entry.id) {
      next.push(row)
      row = changed.next().value
    } else next.push(entry)
  }
  if (row) next.push(row)
  for (const remaining of changed) next.push(remaining)
  return { ...state, entries: next }
}

/** One options-only connection per mounted page. Recording itself belongs to the worker. */
export function useActivity() {
  const port = useRef<Browser.runtime.Port | null>(null)
  const [snapshot, setSnapshot] = useState<ActivitySnapshot>()
  const [disconnected, setDisconnected] = useState(false)
  useEffect(() => {
    if (disconnected) return
    const receive = (update: ActivityUpdate) =>
      setSnapshot((previous) => mergeActivity(previous, update))
    const onDisconnect = () => {
      setSnapshot(undefined)
      setDisconnected(true)
    }
    try {
      const connection = browser.runtime.connect({ name: ACTIVITY_PORT })
      port.current = connection
      connection.onMessage.addListener(receive)
      connection.onDisconnect.addListener(onDisconnect)
      return () => {
        connection.onMessage.removeListener(receive)
        connection.onDisconnect.removeListener(onDisconnect)
        connection.disconnect()
        port.current = null
      }
    } catch {
      onDisconnect()
      return
    }
  }, [disconnected])
  function send(action: ActivityCommand) {
    try {
      port.current?.postMessage(action)
    } catch {
      setSnapshot(undefined)
      setDisconnected(true)
    }
  }
  return {
    snapshot,
    disconnected,
    send,
    reconnect: () => setDisconnected(false),
  }
}
