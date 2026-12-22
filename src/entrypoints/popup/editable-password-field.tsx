import { WandSparklesIcon } from "lucide-react"
import type { ReactNode } from "react"
import { callBackground } from "@/background/api"
import { FormField } from "@/components/keyward/form-field"
import { PasswordStrengthMeter } from "@/components/keyward/password-strength-meter"
import { SecretInput } from "@/components/keyward/secret-input"
import { Button } from "@/components/ui/button"
import { t } from "@/lib/i18n"
import { generateForHost } from "@/lib/password-profile"

/** A controlled password field that applies site rules and records generated passwords. */
export function EditablePasswordField({
  id,
  label,
  value,
  onChange,
  shown,
  onShownChange,
  getHost,
  historySite,
  userInputs,
  required,
  readOnly,
  autoFocus,
  children,
}: {
  id: string
  label: string
  value: string
  onChange: (password: string) => void
  shown: boolean
  onShownChange: (shown: boolean) => void
  getHost: () => string | null
  /** Keep the caller's original site text in history, even when rules use its parsed host. */
  historySite?: string
  userInputs: string[]
  required?: boolean
  readOnly?: boolean
  autoFocus?: boolean
  children?: ReactNode
}) {
  const generate = async () => {
    const host = getHost()
    const generated = await generateForHost(host)
    onChange(generated)
    onShownChange(true)
    await callBackground("generator.record", {
      password: generated,
      site: historySite ?? host ?? "",
    }).catch(() => {})
  }

  return (
    <FormField label={label} htmlFor={id}>
      <SecretInput
        id={id}
        shown={shown}
        onShownChange={onShownChange}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        readOnly={readOnly}
        autoFocus={autoFocus}
        action={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground hover:text-foreground"
            aria-label={t("popup.add.generate")}
            title={t("popup.add.generate")}
            disabled={readOnly}
            onClick={() => void generate()}
          >
            <WandSparklesIcon />
          </Button>
        }
      />
      {children}
      <PasswordStrengthMeter password={value} userInputs={userInputs} />
    </FormField>
  )
}
