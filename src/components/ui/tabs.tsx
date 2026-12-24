import { Tabs as TabsPrimitive } from "@base-ui/react/tabs"
import { cn } from "cn"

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

/** Tabs switch panels, while settings use a toggle group. Both use the same
 * track and a single sliding selection, with keyboard focus drawn inside it. */
export const segmentTrack =
  "relative inline-flex h-8 w-fit items-center gap-0 rounded-lg bg-muted p-[3px]"
export const segmentIndicator =
  "pointer-events-none absolute rounded-md border border-accent-border bg-accent transition-[left,top,width,height] duration-200 ease-out motion-reduce:transition-none"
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
      <TabsIndicator />
      {children}
    </TabsPrimitive.List>
  )
}

function TabsIndicator({ className, ...props }: TabsPrimitive.Indicator.Props) {
  return (
    <TabsPrimitive.Indicator
      data-slot="tabs-indicator"
      className={cn(
        segmentIndicator,
        "top-(--active-tab-top) left-(--active-tab-left) h-(--active-tab-height) w-(--active-tab-width)",
        className,
      )}
      {...props}
    />
  )
}

function TabsTrigger({ className, ...props }: TabsPrimitive.Tab.Props) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(
        segmentItem,
        "flex-1 gap-1.5 px-1.5 data-active:text-accent-foreground data-active:hover:text-accent-foreground group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
  return (
    <TabsPrimitive.Panel
      data-slot="tabs-content"
      // The panel left behind stays mounted for a frame, which would stack it on the new one.
      className={cn(
        "flex-1 text-sm outline-none data-ending-style:hidden",
        className,
      )}
      {...props}
    />
  )
}

export { Tabs, TabsContent, TabsList, TabsTrigger }
