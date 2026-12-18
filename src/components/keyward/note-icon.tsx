import { StickyNoteIcon } from "lucide-react"
import { cn } from "@/lib/utils"

/** The glyph a secure note shows where a login shows its site icon. */
export function NoteIcon({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center text-muted-foreground",
        className,
      )}
    >
      <StickyNoteIcon className="size-5" />
    </span>
  )
}
