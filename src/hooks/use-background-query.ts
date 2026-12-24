import { useCallback, useEffect, useEffectEvent, useState } from "react"
import { type BackgroundApi, callBackground } from "@/background/api"

type Request = keyof BackgroundApi & string

interface BackgroundQuery<T> {
  /** The reply; null until it arrives, and when the request failed before any reply came. */
  data: T | null
  /** Why the last request failed; null while none has failed since the last reply. */
  error: unknown
  /** Asks again; the reply so far stays until the new one replaces it. */
  reload: () => void
  /** Changes the reply in place, as after a change the view made itself. */
  update: (change: (data: T) => T) => void
}

/**
 * Asks the background once, and again when the request's payload changes or `reload` is called. A
 * reply to a request that a newer one replaced is dropped. `onError` hears of each failure, for a
 * view that shows it as a toast; others show `error` where the reply would be.
 */
export function useBackgroundQuery<Type extends Request>(
  type: Type,
  payload: BackgroundApi[Type]["payload"],
  {
    enabled = true,
    initial = null,
    onError,
  }: {
    enabled?: boolean
    /** An earlier reply to show until the first one arrives. */
    initial?: BackgroundApi[Type]["result"] | null
    onError?: (error: unknown) => void
  } = {},
): BackgroundQuery<BackgroundApi[Type]["result"]> {
  type Result = BackgroundApi[Type]["result"]
  // Payloads are plain data, so their text tells requests apart; one built anew on each render asks
  // once.
  const key = `${type}:${JSON.stringify(payload) ?? ""}`
  const [reply, setReply] = useState<{
    key: string
    data: Result | null
    error: unknown
  } | null>(() => initial && { key, data: initial, error: null })
  const [loadCount, setLoadCount] = useState(0)

  const ask = useEffectEvent(() => callBackground(type, payload))
  const fail = useEffectEvent((error: unknown) => onError?.(error))
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key`, `enabled`, and `loadCount` ask again.
  useEffect(() => {
    if (!enabled) {
      // Never reuse an old reply when a disabled query (e.g. a locked vault) resumes.
      setReply(null)
      return
    }
    let current = true
    ask().then(
      (data) => {
        if (current) setReply({ key, data, error: null })
      },
      (error) => {
        if (!current) return
        setReply((previous) => ({
          key,
          data: previous?.key === key ? previous.data : null,
          error,
        }))
        fail(error)
      },
    )
    return () => {
      current = false
    }
  }, [key, enabled, loadCount])

  const reload = useCallback(() => setLoadCount((count) => count + 1), [])
  const update = useCallback(
    (change: (data: Result) => Result) =>
      setReply((previous) =>
        previous && previous.data !== null
          ? { ...previous, data: change(previous.data) }
          : previous,
      ),
    [],
  )
  const own = enabled && reply?.key === key ? reply : null
  return { data: own?.data ?? null, error: own?.error ?? null, reload, update }
}
