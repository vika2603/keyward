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
import { Switch } from "@/components/ui/switch"
import { useSavedValue } from "@/hooks/use-saved-value"
import {
  DEFAULT_BASE_URLS,
  type ForwardingService,
  type ForwardingSettings,
  isAliasDomain,
  isForwardingService,
  needsForwardingDomain,
  SERVICE_NAMES,
  validForwardingUrl,
} from "@/lib/email-forwarding"
import {
  forwardingItem,
  isForwardingConfigured,
} from "@/lib/forwarding-settings"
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
          <SelectContent
            align="end"
            alignItemWithTrigger={false}
            className="min-w-[min(20rem,calc(100vw-2rem))]"
          >
            <SelectGroup>
              {SERVICE_NAMES.map(([value, label]) => (
                <ServiceOption key={value} service={value} label={label} />
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </OptionRow>
      <ServiceSettings key={service} service={service} />
    </>
  )
}

function ServiceOption({
  service,
  label,
}: {
  service: ForwardingService
  label: string
}) {
  const item = useMemo(() => forwardingItem(service), [service])
  const settings = useSavedValue(item)
  return (
    <SelectItem
      value={service}
      label={label}
      className="min-h-9 [&>:first-child]:min-w-0 [&>:first-child]:items-center [&>:first-child]:whitespace-normal"
    >
      <span className="min-w-0 flex-1">{label}</span>
      {settings && isForwardingConfigured(service, settings) && (
        <span className="shrink-0 text-xs text-muted-foreground">
          {t("options.email.configured")}
        </span>
      )}
    </SelectItem>
  )
}

function ServiceSettings({ service }: { service: ForwardingService }) {
  const item = useMemo(() => forwardingItem(service), [service])
  const saved = useSavedValue(item)
  const [pending, setPending] = useState<ForwardingSettings | null>(null)
  const settings = pending ?? saved
  if (!settings) return null
  const invalidDomain =
    !!settings.domain.trim() && !isAliasDomain(settings.domain.trim())
  const invalidUrl =
    !!DEFAULT_BASE_URLS[service] &&
    !validForwardingUrl(service, settings.baseUrl)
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
            id="gen-forward-key"
            value={settings.apiKey}
            onChange={(event) => update({ apiKey: event.target.value.trim() })}
            onPaste={(event) => {
              if (service !== "duckduckgo") return
              const token = event.clipboardData
                .getData("text")
                .trim()
                .match(/^(?:Authorization:\s*)?Bearer\s+(\S+)$/i)
              if (!token) return
              event.preventDefault()
              update({ apiKey: token[1] })
            }}
          />
        </div>
      </OptionRow>
      {needsForwardingDomain(service) && (
        <OptionRow
          label={t("popup.generator.forwardingDomain")}
          htmlFor="gen-forward-domain"
          hint={
            invalidDomain && (
              <span id="domain-error" className="text-destructive">
                {t("options.email.invalidDomain")}
              </span>
            )
          }
        >
          <Input
            id="gen-forward-domain"
            className="min-w-0 flex-1"
            spellCheck={false}
            autoComplete="off"
            placeholder="example.com"
            value={settings.domain}
            aria-invalid={invalidDomain}
            aria-describedby={invalidDomain ? "domain-error" : undefined}
            onChange={(event) =>
              update({ domain: event.target.value.trim().replace(/^@/, "") })
            }
          />
        </OptionRow>
      )}
      {DEFAULT_BASE_URLS[service] && (
        <OptionRow
          label={t("popup.generator.forwardingBaseUrl")}
          htmlFor="gen-forward-url"
          hint={
            invalidUrl && (
              <span id="url-error" className="text-destructive">
                {t("options.email.invalidUrl")}
              </span>
            )
          }
        >
          <Input
            id="gen-forward-url"
            className="min-w-0 flex-1"
            spellCheck={false}
            autoComplete="off"
            placeholder={DEFAULT_BASE_URLS[service]}
            value={settings.baseUrl}
            aria-invalid={invalidUrl}
            aria-describedby={invalidUrl ? "url-error" : undefined}
            onChange={(event) => update({ baseUrl: event.target.value.trim() })}
          />
        </OptionRow>
      )}
      {service !== "duckduckgo" && (
        <div className="flex items-center justify-between gap-4 px-2 py-3 text-sm">
          <span id="include-site-label">{t("options.email.privacy")}</span>
          <Switch
            aria-labelledby="include-site-label"
            checked={settings.includeWebsite ?? false}
            onCheckedChange={(includeWebsite) => update({ includeWebsite })}
          />
        </div>
      )}
    </>
  )
}
