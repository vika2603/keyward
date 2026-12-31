import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible"
import { slot } from "./slot"

export const Root = slot(CollapsiblePrimitive.Root, "collapsible")

export const Trigger = slot(CollapsiblePrimitive.Trigger, "collapsible-trigger")

/**
 * Unfolds to the height of its content. It clips a little outside its edges, so the focus ring of a
 * field at an edge stays whole.
 */
export const Content = slot(
  CollapsiblePrimitive.Panel,
  "collapsible-content",
  "h-(--collapsible-panel-height) overflow-clip transition-[height,opacity] duration-200 ease-out [overflow-clip-margin:4px] data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0",
)
