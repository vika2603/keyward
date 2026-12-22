import { SettingsIcon } from "lucide-react"
import { BusyButton } from "@/components/keyward/busy-button"
import {
  CheckboxOption,
  OptionRow,
} from "@/components/keyward/generator-option-row"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { type ForwardingService, SERVICE_NAMES } from "@/lib/email-forwarding"
import type { UsernameOptions, UsernameType } from "@/lib/generator"
import { type MessageKey, t } from "@/lib/i18n"
import { openOptions } from "../header"

const USERNAME_TYPES: [UsernameType, MessageKey][] = [
  ["word", "popup.generator.usernameType.word"],
  ["plusEmail", "popup.generator.usernameType.plusEmail"],
  ["catchAll", "popup.generator.usernameType.catchAll"],
  ["forwarded", "popup.generator.usernameType.forwarded"],
]

/** A username's type, and the word options, address, or forwarding service it uses. */
export function UsernameOptionsForm({
  options,
  generatingAlias,
  services,
  onChange,
  onGenerateAlias,
  awaitingAlias,
}: {
  options: UsernameOptions
  generatingAlias: boolean
  services: ForwardingService[]
  onChange: (patch: Partial<UsernameOptions>) => void
  onGenerateAlias: () => void
  awaitingAlias: boolean
}) {
  const plusEmail = options.type === "plusEmail"

  return (
    <div>
      <OptionRow label={t("popup.generator.usernameType")}>
        <Select
          value={options.type}
          onValueChange={(type) => {
            if (type) onChange({ type })
          }}
          items={USERNAME_TYPES.map(([type, label]) => ({
            value: type,
            label: t(label),
          }))}
        >
          <SelectTrigger
            className="min-w-0 flex-1"
            aria-label={t("popup.generator.usernameType")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {USERNAME_TYPES.map(([type, label]) => (
                <SelectItem key={type} value={type}>
                  {t(label)}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </OptionRow>
      {options.type === "word" && (
        <fieldset
          className="min-w-0 px-2 py-1.5"
          aria-label={t("popup.generator.options")}
        >
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <CheckboxOption
              checked={!!options.pairWords}
              onChange={(pairWords) => onChange({ pairWords })}
              label={t("assist.pair")}
            />
            <CheckboxOption
              checked={options.capitalize}
              onChange={(capitalize) => onChange({ capitalize })}
              label={t("popup.generator.capitalize")}
            />
            <CheckboxOption
              checked={options.includeNumber}
              onChange={(includeNumber) => onChange({ includeNumber })}
              label={t("popup.generator.includeNumber")}
            />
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
          services={services}
          onSelect={(forwardingService) => onChange({ forwardingService })}
          service={options.forwardingService}
          awaitingAlias={awaitingAlias}
          generating={generatingAlias}
          onGenerate={onGenerateAlias}
        />
      )}
    </div>
  )
}

function ForwardingAction({
  services,
  onSelect,
  service,
  awaitingAlias,
  generating,
  onGenerate,
}: {
  services: ForwardingService[]
  onSelect: (service: ForwardingService) => void
  service: ForwardingService
  awaitingAlias: boolean
  generating: boolean
  onGenerate: () => void
}) {
  const ready = services.includes(service)
  const available = SERVICE_NAMES.filter(([id]) => services.includes(id))
  const name = SERVICE_NAMES.find(([id]) => id === service)?.[1]
  return (
    <>
      <OptionRow label={t("popup.generator.forwardingService")}>
        {available.length > (ready ? 1 : 0) ? (
          <Select
            value={ready ? service : null}
            items={available.map(([value, label]) => ({ value, label }))}
            onValueChange={(next) => {
              if (next) onSelect(next)
            }}
            disabled={generating}
          >
            <SelectTrigger
              className="min-w-0 flex-1"
              aria-label={t("popup.generator.forwardingService")}
            >
              <SelectValue placeholder={t("overlay.menu.chooseAlias")} />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {available.map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        ) : (
          <span className="min-w-0 flex-1 text-sm">{name}</span>
        )}
        <Button
          variant="ghost"
          size={services.length ? "icon-sm" : "sm"}
          aria-label={t("overlay.menu.emailSettings")}
          title={t("overlay.menu.emailSettings")}
          onClick={() => openOptions("email")}
        >
          <SettingsIcon />
          {!services.length && t("overlay.menu.emailSettings")}
        </Button>
      </OptionRow>
      {ready && awaitingAlias && (
        <BusyButton className="w-full" busy={generating} onClick={onGenerate}>
          {t("popup.generator.generateAlias")}
        </BusyButton>
      )}
    </>
  )
}
