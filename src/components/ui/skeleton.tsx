import { slot } from "./slot"

/** Holds its place at once but shows only when loading takes a moment, so a quick reply never flashes it. */
const Skeleton = slot(
  "div",
  "skeleton",
  "animate-placeholder rounded-md bg-muted",
)

export { Skeleton }
