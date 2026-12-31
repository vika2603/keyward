import * as Icons from "lucide-react"
import { useRef, useState } from "react"
import { aliasName } from "@/components/keyward/alias-name"
import { useDelayedNotice } from "@/hooks/use-delayed-notice"
import type { AliasMethod } from "@/lib/email-forwarding"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import {
  GeneratorSuggestionRow,
  MenuRow,
  RowAction,
  RowIcon,
  RowWithAction,
} from "./menu-sections"
import type { MenuState } from "./menu-view"

export function AliasMenu(props: {
  state: MenuState
  busy: boolean
  filling: boolean
  compact: boolean
  reveal: boolean
  onFill: () => void
  onSelect: (method: AliasMethod) => void
  onSettings: () => void
}) {
  const { busy } = props
  const [expanded, setExpanded] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const { alias, aliasMethods = [], suggestion, emailAction } = props.state
  const multiple = aliasMethods.length > 1
  const open = expanded && multiple
  const creating = useDelayedNotice(props.filling && !!emailAction, 250)
  const settings = t("overlay.menu.emailSettings")
  const label = multiple ? t("overlay.menu.chooseAlias") : settings
  return (
    <div role="menu" className="mx-1.5 py-1.5">
      {alias && (
        <RowWithAction
          action={
            <RowAction
              ref={trigger}
              title={label}
              aria-label={label}
              aria-expanded={multiple ? open : undefined}
              disabled={busy}
              onClick={() =>
                multiple ? setExpanded(!open) : props.onSettings()
              }
            >
              {multiple ? (
                <Icons.ChevronDown
                  className={cn("transition-transform", open && "rotate-180")}
                />
              ) : (
                <Icons.Settings />
              )}
            </RowAction>
          }
        >
          {suggestion ? (
            <GeneratorSuggestionRow
              field="email"
              suggestion={suggestion}
              sitePassword={false}
              reuse={false}
              compact={props.compact}
              reveal={props.reveal}
              disabled={busy}
              busy={props.filling}
              onFill={props.onFill}
              onRegenerate={() => props.onSelect(alias)}
            />
          ) : (
            <MenuRow
              compact
              disabled={busy}
              busy={props.filling}
              onClick={props.onFill}
            >
              <RowIcon>
                {creating ? (
                  <Icons.LoaderCircle className="motion-safe:animate-spin" />
                ) : (
                  <Icons.Mail />
                )}
              </RowIcon>
              <span className="min-w-0 text-sm">
                {t("overlay.menu.forwardAlias", {
                  service:
                    alias === "duckduckgo" ? "DuckDuckGo" : aliasName(alias),
                })}
              </span>
            </MenuRow>
          )}
        </RowWithAction>
      )}
      {open && (
        <div className="mt-1 border-t pt-1">
          {aliasMethods.map((method) => (
            <MenuRow
              key={method}
              compact
              disabled={busy}
              onClick={() => {
                trigger.current?.focus({ preventScroll: true })
                setExpanded(false)
                if (method !== alias) props.onSelect(method)
              }}
            >
              <RowIcon />
              <span className="flex-1 text-sm">{aliasName(method)}</span>
              {method === alias && (
                <Icons.Check className="size-4 text-brand-ink" />
              )}
            </MenuRow>
          ))}
        </div>
      )}
      {(!alias || open) && (
        <MenuRow compact disabled={busy} onClick={props.onSettings}>
          <RowIcon>
            <Icons.Settings />
          </RowIcon>
          <span className="text-sm">{settings}</span>
        </MenuRow>
      )}
    </div>
  )
}
