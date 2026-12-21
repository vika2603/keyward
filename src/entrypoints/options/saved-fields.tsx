import { useEffect, useState } from "react"
import { notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import { fieldLabels, fieldName } from "@/lib/field-roles"
import { currentLanguage, t } from "@/lib/i18n"
import { fieldRules, type SavedField, setFieldRole } from "@/lib/saved-fields"

export function SavedFields({ query }: { query: string }) {
  const [rules, setRules] = useState<SavedField[]>([])
  useEffect(() => {
    let pending = true
    const stop = fieldRules.watch((value) => {
      pending = false
      setRules(value)
    })
    void fieldRules.getValue().then((value) => {
      if (pending) setRules(value)
    }, notifyError)
    return () => {
      pending = false
      stop()
    }
  }, [])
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
