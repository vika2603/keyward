import { AppWindowIcon, ChevronLeftIcon, SettingsIcon } from "lucide-react"
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
} from "react"
import { openConnectPasswords } from "@/components/keyward/connect-passwords"
import { Button } from "@/components/ui/button"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { closeIfPopup, usePopOut } from "./pop-out"

/**
 * Holds the Back action of the open view, so Escape leaves a view as its Back button does, along
 * with what that button discards.
 */
export const BackActionContext = createContext<RefObject<
  (() => void) | null
> | null>(null)

export function BackHeader({
  title,
  bordered = true,
  focusTitle = false,
  onBack,
  children,
}: {
  /** Left out on a page whose content names it already. */
  title?: string
  bordered?: boolean
  /** Moves the focus to the title as the view opens, for a view that focuses no control itself. */
  focusTitle?: boolean
  onBack: () => void
  children?: ReactNode
}) {
  const titleRef = useRef<HTMLHeadingElement>(null)
  const backAction = useContext(BackActionContext)
  const goBack = useEffectEvent(onBack)
  useEffect(() => {
    if (!backAction) return
    const action = () => goBack()
    backAction.current = action
    return () => {
      if (backAction.current === action) backAction.current = null
    }
  }, [backAction])
  useEffect(() => {
    if (focusTitle) titleRef.current?.focus()
  }, [focusTitle])
  return (
    <div
      className={cn(
        "flex h-12 shrink-0 items-center gap-1.5 bg-background px-2",
        bordered && "border-b border-border/70",
      )}
    >
      <Button
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground hover:text-foreground"
        aria-label={t("popup.back")}
        onClick={onBack}
      >
        <ChevronLeftIcon />
      </Button>
      {title ? (
        <h1
          ref={titleRef}
          tabIndex={focusTitle ? -1 : undefined}
          className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-tight outline-none"
        >
          {title}
        </h1>
      ) : (
        <div className="flex-1" />
      )}
      {children}
      <PopOutButton size="icon-sm" />
    </div>
  )
}

export function PopOutButton({ size = "icon" }: { size?: "icon" | "icon-sm" }) {
  const popOut = usePopOut()
  if (!popOut) return null
  const label = t("popup.popOut")
  return (
    <Button
      variant="ghost"
      size={size}
      className="text-muted-foreground hover:text-foreground"
      aria-label={label}
      title={label}
      onClick={popOut}
    >
      <AppWindowIcon />
    </Button>
  )
}

export function SettingsButton() {
  return (
    <Button
      variant="ghost"
      size="icon"
      className="text-muted-foreground hover:text-foreground"
      aria-label={t("popup.settings")}
      title={t("popup.settings")}
      onClick={() => {
        void browser.runtime.openOptionsPage()
        closeIfPopup()
      }}
    >
      <SettingsIcon />
    </Button>
  )
}

/** Opens the page that connects Passwords; the popup would close anyway once Terminal takes the focus. */
export function openConnectPage(): void {
  void openConnectPasswords()
  closeIfPopup()
}

export function openOptions(hash: string): void {
  void browser.tabs.create({
    url: browser.runtime.getURL(`/options.html#${hash}`),
  })
  closeIfPopup()
}
