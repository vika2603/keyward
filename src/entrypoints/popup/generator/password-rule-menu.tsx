import * as Icons from "lucide-react"
import { Button } from "@/components/ui/button"
import * as Menu from "@/components/ui/dropdown-menu"
import { defaultGeneratorOptions, needsSymbols } from "@/lib/generator"
import { t } from "@/lib/i18n"
import { useOpenOptions } from "../header"
import type { usePasswordProfile } from "./use-password-profile"

type Profile = NonNullable<ReturnType<typeof usePasswordProfile>>

function sourceName(host: string, { source, builtIn }: Profile) {
  if (!source)
    return t(builtIn ? "popup.generator.builtIn" : "popup.generator.global")
  if (source.rule) return source.rule
  return source.site === host ? t("popup.generator.direct") : source.site
}

export function PasswordRuleMenu({ profile }: { profile: Profile }) {
  const openOptions = useOpenOptions()
  const { host, source, dirty } = profile
  if (!host && !dirty && !profile.canTryOriginal) return null
  const scope = host ?? t("popup.generator.global")
  const label = host ? t("popup.generator.siteMenu", { host }) : scope
  const invalid = needsSymbols(profile.options)
  const direct = source?.site === host && !source.rule

  return (
    <Menu.Root>
      <Menu.Trigger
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
        <Icons.ChevronDown className="size-3.5" />
      </Menu.Trigger>
      <Menu.Content align="end" className="w-auto min-w-56 max-w-72">
        <Menu.Group>
          {host && (
            <>
              <Menu.Label className="[overflow-wrap:anywhere]">
                <div className="text-sm text-foreground">{host}</div>
                {sourceName(host, profile)}
              </Menu.Label>
              <Menu.Separator />
            </>
          )}
          {host &&
            (!direct || dirty) &&
            Menu.action(
              Icons.Globe,
              t("popup.generator.saveSite"),
              () => void profile.save("site"),
              { disabled: invalid },
            )}
          {dirty &&
            !source &&
            profile.canUseDefaults &&
            Menu.action(
              Icons.SlidersHorizontal,
              t("popup.generator.saveDefault"),
              () => void profile.save("default"),
              { disabled: invalid },
            )}
          {!dirty &&
            direct &&
            Menu.action(
              Icons.RotateCcw,
              t("popup.generator.inherit"),
              () => void profile.save("inherit"),
            )}
          {!dirty &&
            source &&
            profile.canUseDefaults &&
            Menu.action(
              Icons.SlidersHorizontal,
              t("popup.generator.useDefault"),
              profile.useDefaults,
            )}
          {!dirty &&
            profile.canTryOriginal &&
            Menu.action(
              Icons.RotateCcw,
              t("popup.generator.tryOriginal", {
                length: defaultGeneratorOptions.length,
              }),
              profile.tryOriginal,
            )}
          {dirty &&
            Menu.action(
              Icons.RotateCcw,
              t("popup.generator.restore"),
              profile.reset,
            )}
          {host &&
            Menu.action(Icons.Settings, t("popup.generator.manage"), () =>
              openOptions(`sites?host=${encodeURIComponent(host)}`),
            )}
        </Menu.Group>
      </Menu.Content>
    </Menu.Root>
  )
}
