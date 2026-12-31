import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { cn } from "cn"
import { XIcon } from "lucide-react"
import { ToolButton } from "@/components/ui/button"
import { slot } from "./slot"

export const Root = slot(DialogPrimitive.Root, "dialog")

export const Trigger = slot(DialogPrimitive.Trigger, "dialog-trigger")

const DialogPortal = slot(DialogPrimitive.Portal, "dialog-portal")

const DialogOverlay = slot(
  DialogPrimitive.Backdrop,
  "dialog-overlay",
  "fixed inset-0 isolate z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
)

export function Content({
  className,
  children,
  ...props
}: DialogPrimitive.Popup.Props) {
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 grid w-full grid-cols-[minmax(0,1fr)] max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 duration-100 outline-none sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          className,
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close
          data-slot="dialog-close"
          render={<ToolButton className="absolute top-2 right-2" />}
        >
          <XIcon />
          <span className="sr-only">Close</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Popup>
    </DialogPortal>
  )
}

export const Header = slot("div", "dialog-header", "flex flex-col gap-2")

export const Footer = slot(
  "div",
  "dialog-footer",
  "-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 p-4 sm:flex-row sm:justify-end",
)

export const Title = slot(
  DialogPrimitive.Title,
  "dialog-title",
  "text-base leading-none font-medium",
)

export const Description = slot(
  DialogPrimitive.Description,
  "dialog-description",
  "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
)
