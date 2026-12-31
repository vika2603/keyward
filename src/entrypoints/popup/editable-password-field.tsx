import { WandSparklesIcon } from "lucide-react"
import type { ReactNode } from "react"
import { callBackground } from "@/background/api"
import { FormField } from "@/components/keyward/form-field"
import { PasswordStrengthMeter } from "@/components/keyward/password-strength-meter"
import { SecretInput } from "@/components/keyward/secret-input"
import { ToolButton } from "@/components/ui/button"
import { t } from "@/lib/i18n"
import { generateForHost } from "@/lib/password-profile"

/** A controlled password field that applies site rules and records generated passwords. */
export function EditablePasswordField(props: {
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
  const { onChange, onShownChange, getHost } = props
  const generate = async () => {
    const host = getHost()
    const generated = await generateForHost(host)
    onChange(generated)
    onShownChange(true)
    await callBackground("generator.record", {
      password: generated,
      site: props.historySite ?? host ?? "",
    }).catch(() => {})
  }

  return (
    <FormField label={props.label} htmlFor={props.id}>
      <SecretInput
        id={props.id}
        shown={props.shown}
        onShownChange={onShownChange}
        value={props.value}
        onChange={(event) => onChange(event.target.value)}
        required={props.required}
        readOnly={props.readOnly}
        autoFocus={props.autoFocus}
        action={
          <ToolButton
            className="text-muted-foreground hover:text-foreground"
            actionLabel={t("popup.add.generate")}
            disabled={props.readOnly}
            onClick={() => void generate()}
          >
            <WandSparklesIcon />
          </ToolButton>
        }
      />
      {props.children}
      <PasswordStrengthMeter
        password={props.value}
        userInputs={props.userInputs}
      />
    </FormField>
  )
}
