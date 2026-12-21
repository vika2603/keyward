import { useEffect, useState } from "react"

/** Skip loading indicators and live-region announcements for short waits. */
export function useDelayedNotice(waiting: boolean, delay: number) {
  const [delayed, setDelayed] = useState(false)
  useEffect(() => {
    if (!waiting) {
      setDelayed(false)
      return
    }
    const timer = setTimeout(() => setDelayed(true), delay)
    return () => clearTimeout(timer)
  }, [waiting, delay])
  return waiting && delayed
}
