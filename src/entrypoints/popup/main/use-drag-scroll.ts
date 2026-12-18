import { type RefObject, useEffectEvent, useLayoutEffect } from "react"

const EDGE = 48
const MAX_SPEED = 720 // CSS pixels per second at the edge

/** The browser only sends occasional dragover events when the pointer is held still. */
export function useDragScroll(
  scrollElement: RefObject<HTMLElement | null>,
  dragging: boolean,
  onHover: (element: Element | null) => void,
) {
  const updateHover = useEffectEvent(onHover)
  useLayoutEffect(() => {
    const list = scrollElement.current
    if (!dragging || !list) return

    // Suppress Chromium's own narrow edge zone, which can keep scrolling after Esc.
    const overflow = list.style.overflowY
    list.style.overflowY = "hidden"

    let pointer: { x: number; y: number } | undefined
    let frame = 0
    let speed = 0
    let previous = 0
    let remainder = 0
    const stop = () => {
      cancelAnimationFrame(frame)
      frame = 0
      pointer = undefined
      remainder = 0
    }

    const scroll = (now: number) => {
      const elapsed = Math.min(50, Math.max(0, now - previous))
      previous = now
      const delta = remainder + (speed * elapsed) / 1000
      const step = Math.trunc(delta)
      remainder = delta - step
      if (step) {
        const before = list.scrollTop
        list.scrollTop += step
        if (before === list.scrollTop) return stop()
      }
      frame = requestAnimationFrame(scroll)
    }

    const track = ({ clientX, clientY, target }: DragEvent) => {
      updateHover(target instanceof Element ? target : null)
      if (target instanceof Element && target.closest("[data-unfile]"))
        return stop()
      const { left, right, top, bottom, height } = list.getBoundingClientRect()
      if (clientX < left || clientX > right || !height) return stop()
      // Keep scrolling if the pointer crosses onto the fixed header or footer.
      const edge = Math.min(EDGE, height / 3)
      const distance = Math.min(clientY - top, bottom - clientY)
      if (distance >= edge) return stop()
      const strength = 1 - Math.max(0, distance) / edge
      const direction = clientY < top + edge ? -1 : 1
      pointer = { x: clientX, y: clientY }
      speed = direction * MAX_SPEED * strength ** 2
      if (!frame) {
        previous = performance.now()
        frame = requestAnimationFrame(scroll)
      }
    }

    const leave = () => {
      stop()
      updateHover(null)
    }
    const controller = new AbortController()
    const options = { capture: true, signal: controller.signal }
    // A stationary pointer can pass over many virtual rows without another drag event.
    list.addEventListener(
      "scroll",
      () => {
        if (pointer)
          updateHover(document.elementFromPoint(pointer.x, pointer.y))
      },
      options,
    )
    document.addEventListener("dragenter", track, options)
    document.addEventListener("dragover", track, options)
    document.addEventListener(
      "dragleave",
      (event) => {
        if (!event.relatedTarget) leave()
      },
      options,
    )
    document.addEventListener("drop", stop, options)
    document.addEventListener("dragend", stop, options)
    window.addEventListener("blur", leave, options)
    return () => {
      controller.abort()
      stop()
      list.style.overflowY = overflow
    }
  }, [dragging, scrollElement])
}
