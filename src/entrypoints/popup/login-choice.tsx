import { LoaderCircleIcon } from "lucide-react"
import type { ReactNode } from "react"
import { LoginLabel } from "@/components/keyward/login-label"
import { cn } from "@/lib/utils"

/** A choice in a sign-in or save prompt. Keep focus on the active row while disabling its peers. */
export function LoginChoice(props: {
  id: string
  running: string | null
  icon: ReactNode
  primary: string
  detail: string
  title?: string
  action?: ReactNode
  compact?: boolean
  onChoose: () => void
}) {
  const busy = props.running === props.id
  return (
    <button
      type="button"
      disabled={props.running !== null && !busy}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      onClick={props.running === null ? props.onChoose : undefined}
      className={cn(
        "group/row flex w-full items-center gap-2.5 rounded-lg py-1.5 pr-2.5 pl-2 text-left outline-none hover:bg-accent focus-visible:bg-accent-pressed focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-brand-ink/25 disabled:cursor-wait aria-disabled:cursor-wait",
        props.compact ? "min-h-11" : "min-h-12",
      )}
    >
      {props.icon}
      <LoginLabel
        primary={props.primary}
        primaryTitle={props.title}
        detail={props.detail}
        compact={false}
      />
      {busy ? (
        <LoaderCircleIcon
          aria-hidden
          className="size-4 shrink-0 animate-spin text-muted-foreground"
        />
      ) : (
        props.action
      )}
    </button>
  )
}
