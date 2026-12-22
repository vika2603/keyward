import { useEffect, useRef, useState } from "react"
import { callBackground, type SaveTarget } from "@/background/api"
import { notifyError } from "@/components/keyward/notify"
import type { VaultInfo } from "@/lib/providers/types"

/** The places that can store a login are asked for once typing in the site pauses this long. */
const SITE_TYPING_DELAY_MS = 200

/** Finds destinations for the typed site and retains the selected vault while it is eligible. */
export function useSaveTargets(
  site: string,
  chooseTarget: (choose: (current: string | null) => string | null) => void,
) {
  const [targets, setTargets] = useState<SaveTarget[] | null>(null)
  const [unsupported, setUnsupported] = useState<VaultInfo[]>([])
  const firstLookup = useRef(true)

  useEffect(() => {
    let active = true
    const delay = firstLookup.current ? 0 : SITE_TYPING_DELAY_MS
    firstLookup.current = false
    const timer = setTimeout(
      () =>
        callBackground("popup.saveTargets", { site }).then(
          (result) => {
            if (!active) return
            setTargets(result.targets)
            setUnsupported(result.unsupported)
            chooseTarget((current) =>
              result.targets.some((candidate) => candidate.id === current)
                ? current
                : result.defaultTarget,
            )
          },
          (error) => {
            if (!active) return
            // The places found for the previous site may not take this one; this site's are unknown.
            setTargets(null)
            setUnsupported([])
            chooseTarget(() => null)
            notifyError(error)
          },
        ),
      delay,
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [site, chooseTarget])

  return { targets, unsupported }
}
