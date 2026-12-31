import { Tooltip } from "@base-ui/react/tooltip"
import {
  type LucideIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
} from "lucide-react"
import { type CSSProperties, useState } from "react"
import keywardIcon from "@/assets/icon.svg"
import { useResizableColumn } from "@/components/keyward/resizable-column"
import { ToolButton } from "@/components/ui/button"
import { useWindowWidth } from "@/hooks/use-window-width"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { inPanel } from "./navigation"

interface PageLink {
  hash: string
  title: () => string
  Icon: LucideIcon
}

// The panel benefits from the extra space. The full settings tab starts with labels.
const collapsedKey = inPanel
  ? "settings.panel.collapsed"
  : "settings.navigation.collapsed"

const iconWidth = 60
// Keep the icon column anchored while labels appear and disappear.
const rail = "items-center min-[520px]:grid-cols-[44px_minmax(0,1fr)]"

function SettingsBrand({ compact }: { compact: boolean }) {
  const { version } = browser.runtime.getManifest()
  return (
    <div className={cn(rail, "hidden h-12 shrink-0 md:grid")}>
      <img
        src={keywardIcon}
        alt=""
        draggable={false}
        className="size-8 justify-self-center"
      />
      {!compact && (
        <div className="flex flex-col gap-1 leading-none">
          <span className="flex items-baseline gap-2">
            <span className="wordmark">Keyward</span>
            <span className="text-[13px] text-muted-foreground">
              {t("options.nav.heading")}
            </span>
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {t("options.nav.version", { version })}
          </span>
        </div>
      )}
    </div>
  )
}

export function SettingsNavigation(props: {
  pages: readonly PageLink[]
  current: string
}) {
  const viewport = useWindowWidth()
  const wide = viewport >= 520
  const desktop = !inPanel && viewport >= 768
  const [collapsed, setCollapsed] = useState(() => {
    const saved = localStorage.getItem(collapsedKey)
    return saved === null ? inPanel : saved === "1"
  })
  function setCompact(active: boolean) {
    localStorage.setItem(collapsedKey, active ? "1" : "0")
    setCollapsed(active)
  }
  const { size, divider } = useResizableColumn({
    storageKey: inPanel ? "settings.panel.width" : "settings.navigation.width",
    controls: "settings-navigation",
    className: "absolute inset-y-0 -right-1.5 max-[520px]:hidden",
    label: t("options.nav.width"),
    enabled: wide,
    initial: desktop ? 256 : Math.min(176, viewport * 0.24),
    min: desktop ? 216 : 160,
    max: Math.min(360, Math.floor(viewport * 0.36)),
    compact: { width: iconWidth, active: collapsed, set: setCompact },
  })
  const compact = size === iconWidth
  const toggleLabel = compact
    ? t("options.nav.expand")
    : t("options.nav.collapse")
  const ToggleIcon = compact ? PanelLeftOpenIcon : PanelLeftCloseIcon
  return (
    <div
      className={cn(
        "sticky z-10 shrink-0 bg-sidebar min-[520px]:w-(--nav-width) min-[520px]:self-start",
        inPanel ? "top-view-header" : "top-0",
      )}
      style={{ "--nav-width": `${size}px` } as CSSProperties}
    >
      <nav
        id="settings-navigation"
        aria-label={t("options.nav.label")}
        className={cn(
          "flex flex-col gap-4 px-2 pb-2 max-[520px]:border-b max-[520px]:border-sidebar-border min-[520px]:overflow-y-auto min-[520px]:py-3",
          inPanel
            ? "min-[520px]:h-[calc(100svh-var(--spacing-view-header))]"
            : "pt-2 min-[520px]:h-svh md:pt-5",
        )}
      >
        {!inPanel && <SettingsBrand compact={compact} />}
        <div
          className="relative isolate flex gap-1 min-[520px]:flex-col"
          style={
            {
              "--section-index": props.pages.findIndex(
                (page) => page.hash === props.current,
              ),
              "--count": props.pages.length,
            } as CSSProperties
          }
        >
          <span
            aria-hidden="true"
            className="settings-selection pointer-events-none absolute top-0 left-0 -z-10 rounded-lg bg-sidebar-accent"
          />
          {props.pages.map(({ hash, title, Icon }) => {
            const label = title()
            const active = props.current === hash
            return (
              <Tooltip.Root key={hash} disabled={wide && !compact}>
                <Tooltip.Trigger
                  delay={250}
                  render={
                    <a
                      href={`#${hash}`}
                      aria-current={active ? "page" : undefined}
                      aria-label={label}
                      className={cn(
                        "rounded-lg text-sm leading-5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                        rail,
                        "grid h-9 flex-1 min-[520px]:h-10 min-[520px]:flex-none",
                        active
                          ? "font-semibold text-sidebar-accent-foreground"
                          : "text-muted-foreground hover:text-foreground motion-safe:transition-colors motion-safe:duration-100",
                      )}
                    />
                  }
                >
                  <Icon
                    aria-hidden="true"
                    className="size-4.5 justify-self-center"
                  />
                  {!compact && (
                    <span className="hidden whitespace-nowrap min-[520px]:block">
                      {label}
                    </span>
                  )}
                </Tooltip.Trigger>
                <Tooltip.Portal>
                  <Tooltip.Positioner
                    side={wide ? "right" : "bottom"}
                    sideOffset={6}
                    className="z-50"
                  >
                    <Tooltip.Popup
                      role="tooltip"
                      className="rounded-md border bg-popover px-2.5 py-1.5 text-xs font-medium text-popover-foreground shadow-md"
                    >
                      {label}
                    </Tooltip.Popup>
                  </Tooltip.Positioner>
                </Tooltip.Portal>
              </Tooltip.Root>
            )
          })}
        </div>
        <ToolButton
          size="icon"
          onClick={() => setCompact(!compact)}
          actionLabel={toggleLabel}
          aria-expanded={!compact}
          className="mt-auto h-10 w-11 self-start text-muted-foreground max-[520px]:hidden"
        >
          <ToggleIcon aria-hidden="true" />
        </ToolButton>
      </nav>
      {divider}
    </div>
  )
}
