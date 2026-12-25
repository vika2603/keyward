import {
  ContactIcon,
  CreditCardIcon,
  KeyRoundIcon,
  StickyNoteIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import type { RecordKind } from "@/lib/vault-record"

/** The glyph a secure note shows where a login shows its site icon. */
export function NoteIcon({
  className,
  kind,
}: {
  className?: string
  kind?: RecordKind
}) {
  const Icon = kind
    ? { card: CreditCardIcon, identity: ContactIcon, sshKey: KeyRoundIcon }[
        kind
      ]
    : StickyNoteIcon
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center text-muted-foreground",
        className,
      )}
    >
      <Icon className="size-5" />
    </span>
  )
}
