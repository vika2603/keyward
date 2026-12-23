import { ChevronRightIcon } from "lucide-react"
import { useState } from "react"
import { aliasName } from "@/components/keyward/alias-name"
import { notifyError } from "@/components/keyward/notify"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { useForwardingServices } from "@/hooks/use-forwarding-services"
import { useSavedValue } from "@/hooks/use-saved-value"
import { aliasChoices, aliasHistory } from "@/lib/alias-methods"
import {
  type AliasMethod,
  FORWARDING_SERVICES,
  isForwardingService,
} from "@/lib/email-forwarding"
import {
  defaultUsernameOptions,
  type GeneratorChoices,
  generatedItem,
  generatorChoicesItem,
  localAliasParts,
  type UsernameOptions,
} from "@/lib/generator"
import { t } from "@/lib/i18n"
import { ServiceSettings } from "./forwarding-options"
import { Card, ChoiceSelect, PageHeader, Section } from "./parts"

export function EmailPage() {
  const saved = useSavedValue(generatorChoicesItem)
  const services = useForwardingServices()
  const [pending, setPending] = useState<GeneratorChoices | null>(null)
  const [editing, setEditing] = useState<AliasMethod | null>(null)
  const choices = pending ?? saved
  if (!choices) return null
  const username = { ...defaultUsernameOptions, ...choices.username }
  const { configured, enabled, first } = aliasChoices(choices, services)
  const hidden = choices.hiddenAliases ?? []
  const save = (patch: Partial<GeneratorChoices>) => {
    const next = { ...choices, ...patch }
    setPending(next)
    void generatorChoicesItem
      .setValue(next)
      .catch(notifyError)
      .finally(() =>
        setPending((current) => (current === next ? null : current)),
      )
    if (!patch.username) return
    void generatedItem
      .getValue()
      .then(({ username: oldAlias, ...rest }) =>
        oldAlias ? generatedItem.setValue(rest) : undefined,
      )
      .catch(notifyError)
  }

  const prefer = (method: AliasMethod | "word") => {
    if (method === "word") return save({ registrationType: "word" })
    const next: UsernameOptions = isForwardingService(method)
      ? { ...username, type: "forwarded", forwardingService: method }
      : { ...username, type: method }
    save({
      username: next,
      registrationType: next.type,
      registrationService: next.forwardingService,
    })
  }
  const chooseFirst = !first && choices.registrationType !== "word"
  const row = (method: AliasMethod) => {
    const name = aliasName(method)
    const open = editing === method
    const active = enabled.includes(method)
    return (
      <div key={method} className="border-t first:border-t-0">
        <div className="flex items-center gap-3 px-4 py-2">
          <button
            type="button"
            className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-md text-left text-sm font-medium hover:text-brand-ink focus-visible:ring-2 focus-visible:ring-ring"
            aria-expanded={open}
            onClick={() => setEditing(open ? null : method)}
          >
            <ChevronRightIcon
              className={`size-4 shrink-0 text-muted-foreground ${open ? "rotate-90" : ""}`}
            />
            {name}
          </button>
          {configured.includes(method) && (
            <Switch
              aria-label={t("options.email.use", { name })}
              checked={active}
              onCheckedChange={() =>
                save({
                  hiddenAliases: active
                    ? [...hidden, method]
                    : hidden.filter((item) => item !== method),
                })
              }
            />
          )}
        </div>
        {open &&
          (isForwardingService(method) ? (
            <div className="px-3 pb-3 sm:pl-8">
              <ServiceSettings
                service={method}
                onConfigured={() => {
                  if (chooseFirst) prefer(method)
                }}
              />
            </div>
          ) : (
            <LocalAddress
              options={{ ...username, type: method }}
              change={(patch) => {
                const next = { ...username, ...patch }
                if (chooseFirst && localAliasParts({ ...next, type: method }))
                  save({
                    username: { ...next, type: method },
                    registrationType: method,
                  })
                else save({ username: next })
              }}
            />
          ))}
      </div>
    )
  }
  return (
    <>
      <PageHeader title={t("options.email.title")} />
      {enabled.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label htmlFor="alias-default" className="text-sm font-medium">
            {t("options.email.method")}
          </label>
          <ChoiceSelect<AliasMethod | "word">
            id="alias-default"
            className="w-64 max-w-full"
            label={t("options.email.method")}
            value={first ?? "word"}
            names={[
              ...enabled.map((method) => [method, aliasName(method)] as const),
              ["word", t("options.email.word")],
            ]}
            onChange={prefer}
          />
        </div>
      )}
      {(enabled.length > 1 || choices.rememberSiteAlias) && (
        <div className="flex items-center justify-between gap-3 text-sm">
          {t("assist.rememberAlias")}
          <Switch
            aria-label={t("assist.rememberAlias")}
            checked={!!choices.rememberSiteAlias}
            onCheckedChange={(rememberSiteAlias) => {
              save({ rememberSiteAlias })
              if (!rememberSiteAlias)
                void aliasHistory.removeValue().catch(notifyError)
            }}
          />
        </div>
      )}
      <Section title={t("options.email.forwarded")}>
        <Card>{FORWARDING_SERVICES.map(row)}</Card>
      </Section>
      <Section title={t("options.email.localMethods")}>
        <Card>
          {row("plusEmail")}
          {row("catchAll")}
        </Card>
      </Section>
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
