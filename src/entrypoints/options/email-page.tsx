import { useState } from "react"
import { notifyError } from "@/components/keyward/notify"
import { Input } from "@/components/ui/input"
import { useSavedValue } from "@/hooks/use-saved-value"
import { SERVICE_NAMES } from "@/lib/email-forwarding"
import {
  defaultUsernameOptions,
  generatedItem,
  generatorChoicesItem,
  localAliasParts,
  type UsernameOptions,
} from "@/lib/generator"
import { t } from "@/lib/i18n"
import { ForwardingOptions } from "./forwarding-options"
import { Card, PageHeader } from "./parts"

const methods = ["forwarded", "plusEmail", "catchAll", "word"] as const

export function EmailPage() {
  const choices = useSavedValue(generatorChoicesItem)
  const [pending, setPending] = useState<UsernameOptions | null>(null)
  if (!choices) return null
  const options = pending ?? {
    ...defaultUsernameOptions,
    ...choices.username,
    type: choices.registrationType ?? choices.username.type,
  }
  const change = (patch: Partial<UsernameOptions>) => {
    const next = { ...options, ...patch }
    setPending(next)
    void generatorChoicesItem
      .setValue({ ...choices, username: next, registrationType: next.type })
      .catch(notifyError)
      .finally(() =>
        setPending((current) => (current === next ? null : current)),
      )
    // An address shown for the previous method must not reappear in the popup.
    void generatedItem
      .getValue()
      .then(({ username, ...rest }) =>
        username ? generatedItem.setValue(rest) : undefined,
      )
      .catch(notifyError)
  }

  return (
    <>
      <PageHeader title={t("options.email.title")} />
      <fieldset className="min-w-0">
        <legend className="mb-3 text-[15px] font-semibold">
          {t("options.email.method")}
        </legend>
        <Card>
          {methods.map((type) => (
            <div key={type} className="border-t first:border-t-0">
              <label className="flex w-fit max-w-full cursor-pointer items-center gap-3 px-5 py-4">
                <input
                  type="radio"
                  name="alias-method"
                  className="size-4 shrink-0 accent-brand-ink"
                  checked={options.type === type}
                  onChange={() => change({ type })}
                />
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="text-sm font-medium">
                    {t(`options.email.${type}`)}
                  </span>
                  {type === "forwarded" && options.type !== type && (
                    <span className="text-xs text-muted-foreground">
                      {SERVICE_NAMES.map(([, name]) => name).join(" · ")}
                    </span>
                  )}
                </span>
              </label>
              {options.type === type && type === "forwarded" && (
                <div className="px-3 pb-4 sm:pl-10">
                  <ForwardingOptions options={options} onChange={change} />
                  <p className="px-2 pt-2 text-xs text-muted-foreground">
                    {t("options.email.privacy")}
                  </p>
                </div>
              )}
              {options.type === type &&
                (type === "plusEmail" || type === "catchAll") && (
                  <LocalAddress options={options} change={change} />
                )}
            </div>
          ))}
        </Card>
      </fieldset>
    </>
  )
}

function LocalAddress({
  options,
  change,
}: {
  options: UsernameOptions
  change: (patch: Partial<UsernameOptions>) => void
}) {
  const plus = options.type === "plusEmail"
  const key = plus ? "email" : "domain"
  const [draft, setDraft] = useState<string | null>(null)
  const value = draft ?? options[key]
  const parts = localAliasParts({ ...options, [key]: value })
  return (
    <div className="flex flex-col gap-2 px-5 pb-4 sm:pl-12">
      <Input
        aria-label={t(
          plus ? "popup.generator.email" : "popup.generator.domain",
        )}
        type={plus ? "email" : "text"}
        spellCheck={false}
        autoComplete="off"
        value={value}
        placeholder={plus ? "name@example.com" : "example.com"}
        onChange={(event) => {
          setDraft(event.target.value)
          change({ [key]: event.target.value })
        }}
        onBlur={() => setDraft(null)}
        aria-invalid={!!value && !parts}
      />
      {parts && (
        <p className="wrap-anywhere text-sm text-muted-foreground">
          {t("options.email.preview")} · {parts.prefix}r4nd0m42@{parts.domain}
        </p>
      )}
      {value && !parts && draft === null && (
        <p className="text-sm text-destructive">{t("options.email.invalid")}</p>
      )}
    </div>
  )
}
