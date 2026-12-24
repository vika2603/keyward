import { useEffect, useState } from "react"

/** The height reported while something needs room; the page makes its frame no taller than this. */
const ROOM_HEIGHT = 600
/** What needs the room goes ahead without it if the frame has not grown by then. */
const ROOM_WAIT_MS = 300
/** A little longer than a folded section takes to unfold. */
const UNFOLD_MS = 300

/** What may reach past the prompt's card, or change its height. */
type RoomUse = "vault" | "folder" | "options"

/** What a select needs to open only in a frame with room for its list. */
export interface SelectRoomProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onOpenChangeComplete: (open: boolean) => void
}

/**
 * Makes room in the prompt's frame before a list opens or the options unfold. The page resizes the
 * frame a moment after it is asked to: a list flips to the other side of its select once it no
 * longer fits, and a card that grows is cut off until the frame follows. So both wait for the frame
 * to grow, and the frame shrinks only after they are done.
 */
export function useFrameRoom() {
  const [uses, setUses] = useState<readonly RoomUse[]>([])
  const [waiting, setWaiting] = useState<{
    use: RoomUse
    proceed: () => void
  } | null>(null)
  const [openSelect, setOpenSelect] = useState<RoomUse | null>(null)
  const [optionsOpen, setOptionsOpen] = useState(false)

  useEffect(() => {
    if (!waiting) return
    const heightBefore = innerHeight
    const proceed = () => {
      setWaiting(null)
      waiting.proceed()
    }
    const check = () => {
      // In a short window the frame grows only as far as the window goes.
      const hasGrown = innerHeight > heightBefore
      if (hasGrown || innerHeight >= ROOM_HEIGHT) proceed()
    }
    check()
    addEventListener("resize", check)
    const timer = setTimeout(proceed, ROOM_WAIT_MS)
    return () => {
      removeEventListener("resize", check)
      clearTimeout(timer)
    }
  }, [waiting])

  const take = (use: RoomUse, proceed: () => void) => {
    // Only the last press counts: what an earlier one still waits for never opens.
    const replaced = waiting?.use
    setUses((current) => [
      ...current.filter((held) => held !== use && held !== replaced),
      use,
    ])
    setWaiting({ use, proceed })
  }
  const release = (use: RoomUse) =>
    setUses((current) => current.filter((held) => held !== use))

  const selectProps = (name: "vault" | "folder"): SelectRoomProps => ({
    open: openSelect === name,
    onOpenChange: (open) => {
      if (open) take(name, () => setOpenSelect(name))
      else setOpenSelect(null)
    },
    onOpenChangeComplete: (open) => {
      if (!open) release(name)
    },
  })

  const optionsProps = {
    open: optionsOpen,
    onOpenChange: (open: boolean) =>
      take("options", () => {
        setOptionsOpen(open)
        setTimeout(() => release("options"), UNFOLD_MS)
      }),
  }

  return {
    minHeight: uses.length > 0 ? ROOM_HEIGHT : 0,
    selectProps,
    optionsProps,
  }
}
