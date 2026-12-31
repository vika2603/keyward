import { useMemo } from "react"
import { ChoiceSelect } from "@/components/keyward/choice-select"
import { notifyError } from "@/components/keyward/notify"
import { Switch } from "@/components/ui/switch"
import { useSavedValue } from "@/hooks/use-saved-value"
import { FIELD_ROLES, fieldLabels, typeAcceptsRole } from "@/lib/field-roles"
import { currentLanguage, t } from "@/lib/i18n"
import {
  disabledFieldFixes,
  fieldIdentity,
  fieldRules,
  type SavedField,
  setFieldFixes,
  setFieldRole,
} from "@/lib/saved-fields"
import { parseUrl } from "@/lib/site"
import { hasFieldFix, matchingFixes } from "@/lib/site-fixes"

export function FieldFixSwitch(props: { host: string; className: string }) {
  const fixes = matchingFixes(props.host).filter(hasFieldFix)
  if (!fixes.length) return null
  const names = fieldLabels[currentLanguage()]
  const roles = FIELD_ROLES.filter(
    (role) => role !== "auto" && fixes.some((rule) => rule.fields?.[role]),
  )
  const summary = roles.map((role) =>
    role === "unknown" ? t("options.sites.excludeFields") : names[role],
  )
  const paths = fixes.flatMap((rule) => rule.pathPrefix ?? [])
  return (
    <div className={props.className}>
      <span className="text-muted-foreground">
        {t("options.sites.fieldFixes")}
      </span>
      <span className="col-span-2 flex items-center justify-between gap-2">
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {[...summary, ...paths].join(" · ")}
        </span>
        <FieldFixControl host={props.host} />
      </span>
    </div>
  )
}

function FieldFixControl({ host }: { host: string }) {
  const disabled = useSavedValue(disabledFieldFixes)
  const label = t("options.sites.fieldFixes")
  return (
    <Switch
      aria-label={label}
      disabled={!disabled}
      checked={!!disabled && !disabled.includes(host)}
      onCheckedChange={(enabled) =>
        void setFieldFixes(host, enabled).catch(notifyError)
      }
    />
  )
}

export function useFieldGroups() {
  const rules = useSavedValue(fieldRules)
  return useMemo(() => {
    const groups = new Map<string, SavedField[]>()
    for (const rule of rules ?? []) {
      const host = parseUrl(rule.origin)?.hostname
      if (!host) continue
      const group = groups.get(host) ?? []
      group.push(rule)
      groups.set(host, group)
    }
    return groups
  }, [rules])
}

export function SavedFields({ fields }: { fields?: SavedField[] }) {
  if (!fields?.length) return null
  const labels = fieldLabels[currentLanguage()]
  return (
    <fieldset
      aria-label={t("options.sites.fields")}
      className="divide-y divide-border/60 pb-2"
    >
      {fields.map(({ origin, key, role }) => {
        const identity = fieldIdentity(key)
        if (!identity) return null
        const { type, name, form } = identity
        const url = new URL(origin)
        const qualifier = [
          url.protocol !== "https:" || url.port ? origin : "",
          form,
        ]
          .filter(Boolean)
          .join(" · ")
        return (
          <div
            className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1 text-sm"
            key={origin + key}
          >
            <span
              className="min-w-0 flex-1 basis-36 [overflow-wrap:anywhere]"
              title={origin}
            >
              <span className="text-muted-foreground">
                {t("options.sites.field")} ·{" "}
              </span>
              {name}
              {qualifier && (
                <span className="text-muted-foreground"> · {qualifier}</span>
              )}
            </span>
            <ChoiceSelect
              className="max-w-full"
              label={[origin, form, name].filter(Boolean).join(" · ")}
              value={role}
              names={FIELD_ROLES.filter((choice) =>
                typeAcceptsRole(type, choice),
              ).map((choice) => [choice, labels[choice]] as const)}
              onChange={(choice) =>
                void setFieldRole(origin, key, choice).catch(notifyError)
              }
            />
          </div>
        )
      })}
    </fieldset>
  )
}
