import { ChevronDownIcon } from "lucide-react"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/** The chevron labels the existing group button so a click focuses that same control. */
export function FoldToggle(props: { open: boolean; htmlFor: string }) {
  return (
    <label
      htmlFor={props.htmlFor}
      aria-hidden="true"
      title={t("popup.main.toggleGroup")}
      className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
    >
      <ChevronDownIcon
        className={cn(
          "size-3 transition-transform",
          !props.open && "-rotate-90",
        )}
      />
    </label>
  )
}
