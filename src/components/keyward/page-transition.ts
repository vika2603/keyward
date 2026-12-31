import { flushSync } from "react-dom"

/** Swap only ready pages. Keep storage updates outside the navigation animation. */
export function changePage(commit: () => void, back = false) {
  document.activeViewTransition?.skipTransition()
  if (
    !document.startViewTransition ||
    document.hidden ||
    document.querySelector("dialog:modal") ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    commit()
    return
  }
  document.startViewTransition({
    types: [back ? "back" : "forward"],
    update: () => flushSync(commit),
  })
}
