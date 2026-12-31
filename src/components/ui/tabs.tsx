import { Tabs as TabsPrimitive } from "@base-ui/react/tabs"
import { cn } from "cn"
import { slot } from "./slot"

function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: TabsPrimitive.Root.Props) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      className={cn(
        "group/tabs flex gap-2 data-horizontal:flex-col",
        className,
      )}
      {...props}
    />
  )
}

/** Tabs switch panels, while settings use a toggle group. They share a track
 * and item styles. The tab list supplies its own sliding indicator. */
export const segmentTrack =
  "relative inline-flex h-8 w-fit items-center gap-0 rounded-lg bg-muted p-[3px]"
export const segmentItem =
  "relative inline-flex h-full items-center justify-center rounded-md border border-transparent text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none hover:bg-transparent hover:text-foreground focus-visible:border-transparent focus-visible:ring-0 focus-visible:[outline:2px_solid_var(--ring)] focus-visible:-outline-offset-2 disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50"

function TabsList({ className, children, ...props }: TabsPrimitive.List.Props) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cn(
        segmentTrack,
        "group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col",
        className,
      )}
      {...props}
    >
      <TabsPrimitive.Indicator
        data-slot="tabs-indicator"
        className="pointer-events-none absolute top-(--active-tab-top) h-(--active-tab-height) rounded-md border border-accent-border bg-accent transition-[left,top,width,height] duration-200 ease-out motion-reduce:transition-none"
        style={({ activeTabPosition: position, activeTabSize: size }) => {
          if (!position || !size?.width) return
          // Keep the slide inside the track even when the panel shrinks mid-transition.
          const track = position.left + size.width + position.right
          return {
            left: `${(position.left / track) * 100}%`,
            width: `${(size.width / track) * 100}%`,
          }
        }}
      />
      {children}
    </TabsPrimitive.List>
  )
}

const TabsTrigger = slot(
  TabsPrimitive.Tab,
  "tabs-trigger",
  segmentItem,
  "flex-1 gap-1.5 px-1.5 data-active:text-accent-foreground data-active:hover:text-accent-foreground group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
)

// Avoid stacking the leaving panel on its replacement during the final frame.
const TabsContent = slot(
  TabsPrimitive.Panel,
  "tabs-content",
  "flex-1 text-sm outline-none data-ending-style:hidden",
)

export { Tabs, TabsContent, TabsList, TabsTrigger }
