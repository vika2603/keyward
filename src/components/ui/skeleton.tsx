import { cn } from "cn"

/** Holds its place at once but shows only when loading takes a moment, so a quick reply never flashes it. */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-placeholder rounded-md bg-muted", className)}
      {...props}
    />
  )
}

export { Skeleton }
