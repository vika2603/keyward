import { ChevronRightIcon } from "lucide-react"
import { type ReactNode, useState } from "react"
import { aliasName } from "@/components/keyward/alias-name"
import { ChoiceSelect } from "@/components/keyward/choice-select"
import { notifyError } from "@/components/keyward/notify"
import * as Collapsible from "@/components/ui/collapsible"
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
import { cn } from "@/lib/utils"
import { ServiceSettings } from "./forwarding-options"
import { Option, OptionGroup, PageHeader, SwitchOption } from "./parts"

/** One way to make an address. Its name unfolds its settings, and a switch offers it on sign-up. */
function MethodRow(props: {
  name: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Null until the method is set up. */
  offered: boolean | null
  onOfferedChange: () => void
  children: ReactNode
}) {
  return (
    <Collapsible.Root
      open={props.open}
      onOpenChange={props.onOpenChange}
      className="first:mt-1.5"
    >
      <div className="flex items-center gap-3">
        <Collapsible.Trigger className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-md text-left text-sm font-medium outline-none hover:text-brand-ink focus-visible:ring-2 focus-visible:ring-ring aria-expanded:text-brand-ink">
          <ChevronRightIcon
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform",
              props.open && "rotate-90",
            )}
          />
          {props.name}
        </Collapsible.Trigger>
        {props.offered !== null && (
          <Switch
            aria-label={t("options.email.use", { name: props.name })}
            checked={props.offered}
            onCheckedChange={props.onOfferedChange}
          />
        )}
      </div>
      {/* Mounted while folded, so the saved settings are there as it unfolds. Lined up with the name. */}
      <Collapsible.Content keepMounted>
        <div className="pb-3 [--option-label:--spacing(28)] @min-[400px]/settings:pl-6 @min-[500px]/settings:[--option-label:--spacing(32)]">
          {props.children}
        </div>
      </Collapsible.Content>
    </Collapsible.Root>
  )
}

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
    const open = editing === method
    const active = enabled.includes(method)
    return (
      <MethodRow
        key={method}
        name={aliasName(method)}
        open={open}
        onOpenChange={(next) => setEditing(next ? method : null)}
        offered={configured.includes(method) ? active : null}
        onOfferedChange={() =>
          save({
            hiddenAliases: active
              ? [...hidden, method]
              : hidden.filter((item) => item !== method),
          })
        }
      >
        {isForwardingService(method) ? (
          <ServiceSettings
            service={method}
            folded={!open}
            onConfigured={() => {
              if (chooseFirst) prefer(method)
            }}
          />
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
        )}
      </MethodRow>
    )
  }
  return (
    <>
      <PageHeader title={t("options.email.title")} />
      <OptionGroup title={t("options.email.forwarded")}>
        {FORWARDING_SERVICES.map(row)}
      </OptionGroup>
      <OptionGroup title={t("options.email.localMethods")}>
        {row("plusEmail")}
        {row("catchAll")}
      </OptionGroup>
      {(enabled.length > 0 || choices.rememberSiteAlias) && (
        <OptionGroup title={t("options.email.preferences")}>
          {enabled.length > 0 && (
            <Option
              name={
                <label htmlFor="alias-default">
                  {t("options.email.method")}
                </label>
              }
            >
              <ChoiceSelect<AliasMethod | "word">
                id="alias-default"
                className="w-64 @max-[420px]/settings:w-full"
                label={t("options.email.method")}
                value={first ?? "word"}
                names={[
                  ...enabled.map(
                    (method) => [method, aliasName(method)] as const,
                  ),
                  ["word", t("options.email.word")],
                ]}
                onChange={prefer}
              />
            </Option>
          )}
          {(enabled.length > 1 || choices.rememberSiteAlias) && (
            <SwitchOption
              name={t("assist.rememberAlias")}
              checked={!!choices.rememberSiteAlias}
              onCheckedChange={(rememberSiteAlias) => {
                save({ rememberSiteAlias })
                if (!rememberSiteAlias)
                  void aliasHistory.removeValue().catch(notifyError)
              }}
            />
          )}
        </OptionGroup>
      )}
    </>
  )
}

function LocalAddress(props: {
  options: UsernameOptions
  change: (patch: Partial<UsernameOptions>) => void
}) {
  const plus = props.options.type === "plusEmail"
  const key = plus ? "email" : "domain"
  const [draft, setDraft] = useState<string | null>(null)
  const value = draft ?? props.options[key]
  const parts = localAliasParts({ ...props.options, [key]: value })
  return (
    <div className="flex flex-col gap-2 pb-1">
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
          props.change({ [key]: event.target.value })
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
