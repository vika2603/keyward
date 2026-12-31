import { flushSync } from "react-dom"

/** Swap only ready pages. Keep storage updates outside the navigation animation. */
export function changePage(
  commit: () => void,
  motion: "forward" | "back" | "section" | "task" = "forward",
) {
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
    types: [motion],
    update: () => flushSync(commit),
  })
}
