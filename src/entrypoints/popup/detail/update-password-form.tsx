import { RefreshCcwDotIcon } from "lucide-react"
import { useId, useState } from "react"
import { callBackground } from "@/background/api"
import { notify, notifyError } from "@/components/keyward/notify"
import { PasswordStrengthMeter } from "@/components/keyward/password-strength-meter"
import { SecretInput } from "@/components/keyward/secret-input"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { generatePassword, getGeneratorOptions } from "@/lib/generator"
import { t } from "@/lib/i18n"

/** What an update changed, with the login's ID afterwards. */
export interface PasswordUpdate {
  loginId: string
  username: string
  password: string
}

/**
 * Inline form for replacing a login's password, and its username along with it, on providers
 * without full editing (e.g. Apple Passwords, where macOS confirms the update in its own alert).
 */
export function UpdatePasswordForm({
  ids,
  site,
  username,
  apple,
  onSaved,
  onCancel,
}: {
  ids: { vaultId: string; loginId: string }
  site: string
  username: string
  apple: boolean
  onSaved: (update: PasswordUpdate) => void
  onCancel: () => void
}) {
  const usernameId = useId()
  const inputId = useId()
  const [newUsername, setNewUsername] = useState(username)
  const [value, setValue] = useState("")
  const [revealed, setRevealed] = useState(false)
  const [saving, setSaving] = useState(false)

  const generate = async () => {
    const generated = generatePassword(await getGeneratorOptions())
    setValue(generated)
    setRevealed(true)
    await callBackground("generator.record", {
      password: generated,
      site,
    }).catch(() => {})
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!value || saving) return
    setSaving(true)
    const typedUsername = newUsername.trim()
    const renamed = typedUsername !== "" && typedUsername !== username
    try {
      const result = await callBackground("popup.updatePassword", {
        ...ids,
        password: value,
        ...(renamed ? { username: typedUsername } : {}),
      })
      notify(
        renamed
          ? t("popup.detail.loginUpdated")
          : t("popup.detail.passwordUpdated"),
      )
      onSaved({
        loginId: result?.loginId ?? ids.loginId,
        username: renamed ? typedUsername : username,
        password: value,
      })
    } catch (error) {
      notifyError(error)
      setSaving(false)
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-2.5 border-t bg-muted/25 px-3 py-2.5"
    >
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={usernameId}
          className="text-xs font-medium text-muted-foreground"
        >
          {t("popup.detail.username")}
        </label>
        <Input
          id={usernameId}
          value={newUsername}
          onChange={(event) => setNewUsername(event.target.value)}
          disabled={saving}
          autoComplete="off"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={inputId}
          className="text-xs font-medium text-muted-foreground"
        >
          {t("popup.detail.newPassword")}
        </label>
        <SecretInput
          id={inputId}
          value={value}
          shown={revealed}
          onShownChange={setRevealed}
          onChange={(event) => setValue(event.target.value)}
          disabled={saving}
          autoFocus
          action={
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t("popup.generator.regenerate")}
              title={t("popup.generator.regenerate")}
              disabled={saving}
              onClick={() => void generate()}
            >
              <RefreshCcwDotIcon />
            </Button>
          }
        />
        <PasswordStrengthMeter
          password={value}
          userInputs={site ? [site] : []}
        />
      </div>
      {apple && (
        <p className="text-xs text-muted-foreground">
          {t("popup.detail.updatePasswordAppleHint")}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={saving}
          onClick={onCancel}
        >
          {t("popup.edit.cancel")}
        </Button>
        <Button type="submit" size="sm" disabled={!value || saving}>
          {t("popup.detail.updatePassword")}
        </Button>
      </div>
    </form>
  )
}
