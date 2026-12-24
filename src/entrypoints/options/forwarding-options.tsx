import { useMemo, useState } from "react"
import { OptionRow } from "@/components/keyward/generator-option-row"
import { notifyError } from "@/components/keyward/notify"
import { SecretInput } from "@/components/keyward/secret-input"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { useSavedValue } from "@/hooks/use-saved-value"
import {
  DEFAULT_BASE_URLS,
  type ForwardingService,
  type ForwardingSettings,
  isAliasDomain,
  needsForwardingDomain,
  validForwardingUrl,
} from "@/lib/email-forwarding"
import {
  forwardingItem,
  isForwardingConfigured,
} from "@/lib/forwarding-settings"
import { t } from "@/lib/i18n"

export function ServiceSettings({
  service,
  folded = false,
  onConfigured,
}: {
  service: ForwardingService
  /** Out of sight, though still mounted. */
  folded?: boolean
  onConfigured?: () => void
}) {
  const item = useMemo(() => forwardingItem(service), [service])
  const saved = useSavedValue(item)
  const [pending, setPending] = useState<ForwardingSettings | null>(null)
  const [keyShown, setKeyShown] = useState(false)
  if (folded && keyShown) setKeyShown(false)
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
      .then(() => {
        if (
          !isForwardingConfigured(service, settings) &&
          isForwardingConfigured(service, next)
        )
          onConfigured?.()
      })
      .catch(notifyError)
      .finally(() =>
        setPending((current) => (current === next ? null : current)),
      )
  }
  return (
    <>
      <OptionRow
        label={t("popup.generator.forwardingApiKey")}
        htmlFor={`${service}-key`}
        hint={t("options.email.local")}
      >
        <div className="min-w-0 flex-1">
          <SecretInput
            id={`${service}-key`}
            shown={keyShown}
            onShownChange={setKeyShown}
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
          htmlFor={`${service}-domain`}
          hint={
            invalidDomain && (
              <span id={`${service}-domain-error`} className="text-destructive">
                {t("options.email.invalidDomain")}
              </span>
            )
          }
        >
          <Input
            id={`${service}-domain`}
            className="min-w-0 flex-1"
            spellCheck={false}
            autoComplete="off"
            placeholder="example.com"
            value={settings.domain}
            aria-invalid={invalidDomain}
            aria-describedby={
              invalidDomain ? `${service}-domain-error` : undefined
            }
            onChange={(event) =>
              update({ domain: event.target.value.trim().replace(/^@/, "") })
            }
          />
        </OptionRow>
      )}
      {DEFAULT_BASE_URLS[service] && (
        <OptionRow
          label={t("popup.generator.forwardingBaseUrl")}
          htmlFor={`${service}-url`}
          hint={
            invalidUrl && (
              <span id={`${service}-url-error`} className="text-destructive">
                {t("options.email.invalidUrl")}
              </span>
            )
          }
        >
          <Input
            id={`${service}-url`}
            className="min-w-0 flex-1"
            spellCheck={false}
            autoComplete="off"
            placeholder={DEFAULT_BASE_URLS[service]}
            value={settings.baseUrl}
            aria-invalid={invalidUrl}
            aria-describedby={invalidUrl ? `${service}-url-error` : undefined}
            onChange={(event) => update({ baseUrl: event.target.value.trim() })}
          />
        </OptionRow>
      )}
      {service !== "duckduckgo" && (
        <div className="flex items-center justify-between gap-4 py-3 text-sm">
          <span id={`${service}-include-site`}>
            {t("options.email.privacy")}
          </span>
          <Switch
            aria-labelledby={`${service}-include-site`}
            checked={settings.includeWebsite ?? false}
            onCheckedChange={(includeWebsite) => update({ includeWebsite })}
          />
        </div>
      )}
    </>
  )
}
