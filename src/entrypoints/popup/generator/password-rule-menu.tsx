import {
  ChevronDownIcon,
  EllipsisIcon,
  GlobeIcon,
  RotateCcwIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { t } from "@/lib/i18n"
import { openOptions } from "../header"
import type { usePasswordProfile } from "./use-password-profile"

type Profile = NonNullable<ReturnType<typeof usePasswordProfile>>

function sourceName(host: string, { source, builtIn }: Profile) {
  if (!source)
    return t(builtIn ? "popup.generator.builtIn" : "popup.generator.global")
  if (source.rule) return source.rule
  return source.site === host ? t("popup.generator.direct") : source.site
}

export function PasswordRuleMenu({
  host,
  profile,
}: {
  host: string
  profile: Profile
}) {
  const { source, dirty, builtIn } = profile
  const label = t("popup.generator.siteMenu", { host })
  const named = dirty || !!source || builtIn
  const direct = source?.site === host && !source.rule
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={profile.busy}
        render={
          <Button
            variant={dirty ? "default" : "ghost"}
            size={named ? "sm" : "icon-sm"}
            className={
              named
                ? "max-w-36 gap-1"
                : "text-muted-foreground hover:text-foreground"
            }
          />
        }
        aria-label={dirty ? t("popup.generator.saveRules") : label}
        title={label}
      >
        {named ? (
          <>
            <span className="truncate">
              {dirty ? t("popup.generator.saveRules") : host}
            </span>
            <ChevronDownIcon className="size-3.5" />
          </>
        ) : (
          <EllipsisIcon />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-56 max-w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="[overflow-wrap:anywhere]">
            <div className="text-sm text-foreground">{host}</div>
            {sourceName(host, profile)}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {(!direct || dirty) && (
            <DropdownMenuItem onClick={() => void profile.save("site")}>
              <GlobeIcon />
              {t("popup.generator.saveSite")}
            </DropdownMenuItem>
          )}
          {dirty && !source && profile.canUseDefaults && (
            <DropdownMenuItem onClick={() => void profile.save("default")}>
              <SlidersHorizontalIcon />
              {t("popup.generator.saveDefault")}
            </DropdownMenuItem>
          )}
          {!dirty && source && profile.canUseDefaults && (
            <DropdownMenuItem onClick={profile.useDefaults}>
              <SlidersHorizontalIcon />
              {t("popup.generator.useDefault")}
            </DropdownMenuItem>
          )}
          {dirty && (
            <DropdownMenuItem onClick={profile.reset}>
              <RotateCcwIcon />
              {t("popup.generator.restore")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onClick={() =>
              openOptions(`sites?host=${encodeURIComponent(host)}`)
            }
          >
            <SettingsIcon />
            {t("popup.generator.manage")}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
