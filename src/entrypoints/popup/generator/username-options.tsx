import { SettingsIcon } from "lucide-react"
import {
  CheckboxOption,
  OptionRow,
} from "@/components/keyward/generator-option-row"
import { BusyButton, Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { SelectList } from "@/components/ui/select"
import { type ForwardingService, SERVICE_NAMES } from "@/lib/email-forwarding"
import type { UsernameOptions, UsernameType } from "@/lib/generator"
import { type MessageKey, t } from "@/lib/i18n"
import { useOpenOptions } from "../header"

const USERNAME_TYPES: [UsernameType, MessageKey][] = [
  ["word", "popup.generator.usernameType.word"],
  ["plusEmail", "popup.generator.usernameType.plusEmail"],
  ["catchAll", "popup.generator.usernameType.catchAll"],
  ["forwarded", "popup.generator.usernameType.forwarded"],
]

/** A username's type, and the word options, address, or forwarding service it uses. */
export function UsernameOptionsForm(props: {
  options: UsernameOptions
  generatingAlias: boolean
  services: ForwardingService[]
  onChange: (patch: Partial<UsernameOptions>) => void
  onGenerateAlias: () => void
  awaitingAlias: boolean
}) {
  const { options, onChange } = props
  const plusEmail = options.type === "plusEmail"

  return (
    <div>
      <OptionRow label={t("popup.generator.usernameType")}>
        <SelectList
          value={options.type}
          onValueChange={(type) => {
            if (type) onChange({ type })
          }}
          items={USERNAME_TYPES.map(([type, label]) => ({
            value: type,
            label: t(label),
          }))}
          className="min-w-0 flex-1"
          label={t("popup.generator.usernameType")}
        />
      </OptionRow>
      {options.type === "word" && (
        <fieldset
          className="min-w-0 py-1.5"
          aria-label={t("popup.generator.options")}
        >
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {(
              [
                ["pairWords", "assist.pair"],
                ["capitalize", "popup.generator.capitalize"],
                ["includeNumber", "popup.generator.includeNumber"],
              ] as const
            ).map(([key, label]) => (
              <CheckboxOption
                key={key}
                checked={!!options[key]}
                onChange={(value) => onChange({ [key]: value })}
                label={t(label as MessageKey)}
              />
            ))}
          </div>
        </fieldset>
      )}
      {(plusEmail || options.type === "catchAll") && (
        <OptionRow
          label={
            plusEmail ? t("popup.generator.email") : t("popup.generator.domain")
          }
          htmlFor="gen-address"
          hint={
            plusEmail
              ? t("popup.generator.emailHint")
              : t("popup.generator.domainHint")
          }
        >
          <Input
            id="gen-address"
            className="min-w-0 flex-1"
            spellCheck={false}
            autoComplete="off"
            placeholder={plusEmail ? "name@example.com" : "example.com"}
            value={plusEmail ? options.email : options.domain}
            onChange={(event) =>
              onChange(
                plusEmail
                  ? { email: event.target.value }
                  : { domain: event.target.value },
              )
            }
          />
        </OptionRow>
      )}
      {options.type === "forwarded" && (
        <ForwardingAction
          services={props.services}
          onSelect={(forwardingService) => onChange({ forwardingService })}
          service={options.forwardingService}
          awaitingAlias={props.awaitingAlias}
          generating={props.generatingAlias}
          onGenerate={props.onGenerateAlias}
        />
      )}
    </div>
  )
}

function ForwardingAction(props: {
  services: ForwardingService[]
  onSelect: (service: ForwardingService) => void
  service: ForwardingService
  awaitingAlias: boolean
  generating: boolean
  onGenerate: () => void
}) {
  const { services, onSelect } = props
  const openOptions = useOpenOptions()
  const ready = services.includes(props.service)
  const available = SERVICE_NAMES.filter(([id]) => services.includes(id))
  const name = SERVICE_NAMES.find(([id]) => id === props.service)?.[1]
  return (
    <>
      <OptionRow label={t("popup.generator.forwardingService")}>
        {available.length > (ready ? 1 : 0) ? (
          <SelectList
            value={ready ? props.service : null}
            items={available.map(([value, label]) => ({ value, label }))}
            onValueChange={(next) => {
              if (next) onSelect(next)
            }}
            disabled={props.generating}
            className="min-w-0 flex-1"
            label={t("popup.generator.forwardingService")}
            placeholder={t("overlay.menu.chooseAlias")}
            alignItemWithTrigger={false}
          />
        ) : (
          <span className="min-w-0 flex-1 text-sm">{name}</span>
        )}
        <Button
          variant="ghost"
          size={services.length ? "icon-sm" : "sm"}
          actionLabel={t("overlay.menu.emailSettings")}
          onClick={() => openOptions("email")}
        >
          <SettingsIcon />
          {!services.length && t("overlay.menu.emailSettings")}
        </Button>
      </OptionRow>
      {ready && props.awaitingAlias && (
        <BusyButton
          className="w-full"
          busy={props.generating}
          onClick={props.onGenerate}
        >
          {t("popup.generator.generateAlias")}
        </BusyButton>
      )}
    </>
  )
}
