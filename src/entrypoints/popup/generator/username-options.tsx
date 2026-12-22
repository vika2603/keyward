import { SettingsIcon } from "lucide-react"
import { useEffect } from "react"
import { BusyButton } from "@/components/keyward/busy-button"
import {
  CheckboxOption,
  OptionRow,
} from "@/components/keyward/generator-option-row"
import { notifyError } from "@/components/keyward/notify"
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
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { type ForwardingService, SERVICE_NAMES } from "@/lib/email-forwarding"
import {
  defaultUsernameOptions,
  type UsernameOptions,
  type UsernameType,
} from "@/lib/generator"
import { type MessageKey, t } from "@/lib/i18n"
import { openOptions } from "../header"
import { isPoppedOut } from "../pop-out"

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
  forwardingReady,
  onChange,
  onGenerateAlias,
  awaitingAlias,
}: {
  options: UsernameOptions
  generatingAlias: boolean
  forwardingReady: boolean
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
          ready={forwardingReady}
          service={options.forwardingService}
          awaitingAlias={awaitingAlias}
          generating={generatingAlias}
          onGenerate={onGenerateAlias}
        />
      )}
    </div>
  )
}

export function useForwardingReady(service: ForwardingService | undefined) {
  const { data: ready, reload } = useBackgroundQuery(
    "generator.forwardingStatus",
    { service: service ?? defaultUsernameOptions.forwardingService },
    { enabled: !!service, onError: notifyError },
  )
  useEffect(() => {
    if (!isPoppedOut || !service) return
    const refresh = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && `emailAlias.${service}` in changes) reload()
    }
    browser.storage.onChanged.addListener(refresh)
    return () => browser.storage.onChanged.removeListener(refresh)
  }, [reload, service])
  return !!ready
}

function ForwardingAction({
  ready,
  service,
  awaitingAlias,
  generating,
  onGenerate,
}: {
  ready: boolean
  service: ForwardingService
  awaitingAlias: boolean
  generating: boolean
  onGenerate: () => void
}) {
  const name = SERVICE_NAMES.find(([id]) => id === service)?.[1]
  return (
    <>
      <OptionRow label={t("popup.generator.forwardingService")}>
        <span className="min-w-0 flex-1 text-sm">{name}</span>
        <Button
          variant="ghost"
          size={ready ? "icon-sm" : "sm"}
          aria-label={t("overlay.menu.emailSettings")}
          title={t("overlay.menu.emailSettings")}
          onClick={() => openOptions("email")}
        >
          <SettingsIcon />
          {!ready && t("overlay.menu.emailSettings")}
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
