import { useMemo, useState } from "react"
import { OptionRow } from "@/components/keyward/generator-option-row"
import { notifyError } from "@/components/keyward/notify"
import { SecretInput } from "@/components/keyward/secret-input"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useSavedValue } from "@/hooks/use-saved-value"
import {
  DEFAULT_BASE_URLS,
  type ForwardingService,
  type ForwardingSettings,
  isForwardingService,
  needsForwardingDomain,
  SERVICE_NAMES,
} from "@/lib/email-forwarding"
import { forwardingItem } from "@/lib/forwarding-settings"
import type { UsernameOptions } from "@/lib/generator"
import { t } from "@/lib/i18n"

export function ForwardingOptions({
  options,
  onChange,
}: {
  options: UsernameOptions
  onChange: (patch: Partial<UsernameOptions>) => void
}) {
  const service = options.forwardingService
  return (
    <>
      <OptionRow label={t("popup.generator.forwardingService")}>
        <Select
          value={service}
          onValueChange={(next) => {
            if (isForwardingService(next)) onChange({ forwardingService: next })
          }}
          items={SERVICE_NAMES.map(([value, label]) => ({ value, label }))}
        >
          <SelectTrigger
            className="min-w-0 flex-1"
            aria-label={t("popup.generator.forwardingService")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {SERVICE_NAMES.map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </OptionRow>
      <ServiceSettings key={service} service={service} />
    </>
  )
}

function ServiceSettings({ service }: { service: ForwardingService }) {
  const item = useMemo(() => forwardingItem(service), [service])
  const saved = useSavedValue(item)
  const [pending, setPending] = useState<ForwardingSettings | null>(null)
  const settings = pending ?? saved
  if (!settings) return null
  const update = (patch: Partial<ForwardingSettings>) => {
    const next = { ...settings, ...patch }
    setPending(next)
    void item
      .setValue(next)
      .catch(notifyError)
      .finally(() =>
        setPending((current) => (current === next ? null : current)),
      )
  }
  return (
    <>
      <OptionRow
        label={t("popup.generator.forwardingApiKey")}
        htmlFor="gen-forward-key"
        hint={t("options.email.local")}
      >
        <div className="min-w-0 flex-1">
          <SecretInput
            key={service}
            id="gen-forward-key"
            value={settings.apiKey}
            onChange={(event) => update({ apiKey: event.target.value })}
          />
        </div>
      </OptionRow>
      {needsForwardingDomain(service) && (
        <OptionRow
          label={t("popup.generator.forwardingDomain")}
          htmlFor="gen-forward-domain"
        >
          <Input
            id="gen-forward-domain"
            className="min-w-0 flex-1"
            spellCheck={false}
            autoComplete="off"
            placeholder="example.com"
            value={settings.domain}
            onChange={(event) => update({ domain: event.target.value })}
          />
        </OptionRow>
      )}
      {DEFAULT_BASE_URLS[service] && (
        <OptionRow
          label={t("popup.generator.forwardingBaseUrl")}
          htmlFor="gen-forward-url"
        >
          <Input
            id="gen-forward-url"
            className="min-w-0 flex-1"
            spellCheck={false}
            autoComplete="off"
            placeholder={DEFAULT_BASE_URLS[service]}
            value={settings.baseUrl}
            onChange={(event) => update({ baseUrl: event.target.value })}
          />
        </OptionRow>
      )}
    </>
  )
}
