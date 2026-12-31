import { SecretInput } from "@/components/keyward/secret-input"
import { t } from "@/lib/i18n"

/** An authenticator key, a secret like a password: hidden until its eye button shows it. */
export function CodeKeyInput(props: {
  id?: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <SecretInput
      id={props.id}
      showLabel={t("popup.edit.showCodeKey")}
      hideLabel={t("popup.edit.hideCodeKey")}
      value={props.value}
      placeholder={t("popup.edit.codeKeyHint")}
      onChange={(event) => props.onChange(event.target.value)}
    />
  )
}
