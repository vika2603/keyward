import {
  ChevronDownIcon,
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
import { defaultGeneratorOptions, needsSymbols } from "@/lib/generator"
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

export function PasswordRuleMenu({ profile }: { profile: Profile }) {
  const { host, source, dirty } = profile
  if (!host && !dirty && !profile.canTryOriginal) return null
  const scope = host ?? t("popup.generator.global")
  const label = host ? t("popup.generator.siteMenu", { host }) : scope
  const invalid = needsSymbols(profile.options)
  const direct = source?.site === host && !source.rule
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={profile.busy}
        render={
          <Button
            variant={dirty ? "default" : "ghost"}
            size="sm"
            className={
              dirty
                ? "mr-1 max-w-32 gap-1"
                : "mr-1 min-w-0 max-w-[35%] gap-1 px-1.5 text-muted-foreground hover:text-foreground"
            }
          />
        }
        aria-label={dirty ? t("popup.generator.saveRules") : label}
        title={label}
      >
        <span className="truncate">
          {dirty ? t("popup.generator.saveRules") : scope}
        </span>
        <ChevronDownIcon className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-56 max-w-72">
        <DropdownMenuGroup>
          {host && (
            <>
              <DropdownMenuLabel className="[overflow-wrap:anywhere]">
                <div className="text-sm text-foreground">{host}</div>
                {sourceName(host, profile)}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
            </>
          )}
          {host && (!direct || dirty) && (
            <DropdownMenuItem
              disabled={invalid}
              onClick={() => void profile.save("site")}
            >
              <GlobeIcon />
              {t("popup.generator.saveSite")}
            </DropdownMenuItem>
          )}
          {dirty && !source && profile.canUseDefaults && (
            <DropdownMenuItem
              disabled={invalid}
              onClick={() => void profile.save("default")}
            >
              <SlidersHorizontalIcon />
              {t("popup.generator.saveDefault")}
            </DropdownMenuItem>
          )}
          {!dirty && direct && (
            <DropdownMenuItem onClick={() => void profile.save("inherit")}>
              <RotateCcwIcon />
              {t("popup.generator.inherit")}
            </DropdownMenuItem>
          )}
          {!dirty && source && profile.canUseDefaults && (
            <DropdownMenuItem onClick={profile.useDefaults}>
              <SlidersHorizontalIcon />
              {t("popup.generator.useDefault")}
            </DropdownMenuItem>
          )}
          {!dirty && profile.canTryOriginal && (
            <DropdownMenuItem onClick={profile.tryOriginal}>
              <RotateCcwIcon />
              {t("popup.generator.tryOriginal", {
                length: defaultGeneratorOptions.length,
              })}
            </DropdownMenuItem>
          )}
          {dirty && (
            <DropdownMenuItem onClick={profile.reset}>
              <RotateCcwIcon />
              {t("popup.generator.restore")}
            </DropdownMenuItem>
          )}
          {host && (
            <DropdownMenuItem
              onClick={() =>
                openOptions(`sites?host=${encodeURIComponent(host)}`)
              }
            >
              <SettingsIcon />
              {t("popup.generator.manage")}
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
