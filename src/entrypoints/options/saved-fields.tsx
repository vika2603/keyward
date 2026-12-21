import { useEffect, useState } from "react"
import { notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { FIELD_ROLES, fieldLabels, fieldName } from "@/lib/field-roles"
import { currentLanguage, t } from "@/lib/i18n"
import {
  disabledFieldFixes,
  fieldRules,
  setFieldFixes,
  setFieldRole,
} from "@/lib/saved-fields"
import { hasFieldFix, matchingFixes } from "@/lib/site-fixes"

function useSavedList<T>(item: {
  getValue(): Promise<T[]>
  watch(callback: (value: T[]) => void): () => void
}) {
  const [rules, setRules] = useState<T[] | null>(null)
  useEffect(() => {
    let pending = true
    const stop = item.watch((value) => {
      pending = false
      setRules(value)
    })
    void item.getValue().then((value) => {
      if (pending) setRules(value)
    }, notifyError)
    return () => {
      pending = false
      stop()
    }
  }, [item])
  return rules
}

export function FieldFixSwitch({
  host,
  className,
}: {
  host: string
  className: string
}) {
  const fixes = matchingFixes(host).filter(hasFieldFix)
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
    <div className={className}>
      <span className="text-muted-foreground">
        {t("options.sites.fieldFixes")}
      </span>
      <span className="col-span-2 flex items-center justify-between gap-2">
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {[...summary, ...paths].join(" · ")}
        </span>
        <FieldFixControl host={host} />
      </span>
    </div>
  )
}

function FieldFixControl({ host }: { host: string }) {
  const disabled = useSavedList(disabledFieldFixes)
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

export function SavedFields({ query }: { query: string }) {
  const rules = useSavedList(fieldRules) ?? []
  const matches = rules.filter(({ origin }) =>
    new URL(origin).hostname.includes(query),
  )
  if (!matches.length) return null
  const labels = fieldLabels[currentLanguage()]
  return (
    <section className="mt-6">
      <h3 className="mb-2 text-sm font-semibold">
        {t("options.sites.fields")}
      </h3>
      <div className="divide-y">
        {matches.map(({ origin, key, role }) => {
          return (
            <div
              className="flex items-center gap-3 py-2 text-sm"
              key={origin + key}
            >
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {origin} · {fieldName(key)}
              </span>
              <span className="text-muted-foreground">{labels[role]}</span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  void setFieldRole(origin, key, "auto").catch(notifyError)
                }
              >
                {labels.auto}
              </Button>
            </div>
          )
        })}
      </div>
    </section>
  )
}
