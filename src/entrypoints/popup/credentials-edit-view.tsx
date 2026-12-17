import { ExternalLinkIcon, WandSparklesIcon } from "lucide-react"
import { useState } from "react"
import { callBackground } from "@/background/api"
import { BusyButton } from "@/components/keyward/busy-button"
import { FormField } from "@/components/keyward/form-field"
import { notify, notifyError } from "@/components/keyward/notify"
import { PasswordStrengthMeter } from "@/components/keyward/password-strength-meter"
import { SecretInput } from "@/components/keyward/secret-input"
import { confirmsWithSystem } from "@/components/keyward/vault-traits"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { useAction } from "@/hooks/use-action"
import { generatePassword } from "@/lib/generator"
import { t } from "@/lib/i18n"
import {
  type LoginSummary,
  VaultError,
  type VaultInfo,
} from "@/lib/providers/types"
import { passwordOptionsFor } from "@/lib/settings"
import { CodeKeyInput } from "./code-key-input"
import { BackHeader } from "./header"

/**
 * Changes a login's username and password, for vaults that change no other field and a username
 * only along with a new password, as Apple Passwords does. An authenticator key typed here goes to
 * the Passwords app, which asks on the Mac which login gets it. Ends with the login as it is
 * afterwards.
 */
export function CredentialsEditView({
  vault,
  login,
  onDone,
  onCancel,
  onOpenPasswords,
}: {
  vault: VaultInfo
  login: LoginSummary
  onDone: (login: LoginSummary) => void
  onCancel: () => void
  onOpenPasswords?: () => Promise<void>
}) {
  const [username, setUsername] = useState(login.username)
  const [password, setPassword] = useState("")
  const [revealed, setRevealed] = useState(false)
  const [codeKey, setCodeKey] = useState("")
  const { busy: saving, run } = useAction()
  const site = login.host ?? ""
  const apple = vault.kind === "apple"

  const generate = async () => {
    const generated = generatePassword(
      await passwordOptionsFor(login.host ?? null),
    )
    setPassword(generated)
    setRevealed(true)
    await callBackground("generator.record", {
      password: generated,
      site,
    }).catch(() => {})
  }

  const typedUsername = username.trim()
  const renamed = typedUsername !== "" && typedUsername !== login.username
  const typedKey = codeKey.trim()
  const hasChange = password !== "" || typedKey !== ""

  const updatePassword = async (): Promise<LoginSummary> => {
    const result = await callBackground("popup.updatePassword", {
      vaultId: vault.id,
      loginId: login.id,
      password,
      ...(renamed ? { username: typedUsername } : {}),
    })
    const updated = {
      ...login,
      id: result?.loginId ?? login.id,
      username: renamed ? typedUsername : login.username,
    }
    notify(
      renamed
        ? t("popup.detail.loginUpdated")
        : t("popup.detail.passwordUpdated"),
      "success",
    )
    return updated
  }

  /** Changes the username and password, then hands the key on; each step reports its own result. */
  const save = () => {
    if (!hasChange) return
    if (renamed && !password) {
      notifyError(
        new VaultError(
          "A username changes only with a new password",
          "apple.usernameUnchanged",
        ),
      )
      return
    }
    void run(async () => {
      let current = login
      try {
        if (password) current = await updatePassword()
        if (typedKey) {
          await callBackground("popup.setUpLoginCode", {
            vaultId: vault.id,
            loginId: current.id,
            key: typedKey,
          })
          notify(t("popup.codeSetup.appleOpened"))
        }
      } catch (error) {
        // A step that went through already changed the login; the view goes on from it.
        if (current !== login) onDone(current)
        throw error
      }
      onDone(current)
    })
  }

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <BackHeader title={t("popup.edit.title")} onBack={onCancel} />
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3">
        <FormField label={t("popup.add.username")} htmlFor="edit-username">
          <Input
            id="edit-username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            readOnly={saving}
            autoComplete="off"
          />
        </FormField>
        <FormField
          label={t("popup.detail.newPassword")}
          htmlFor="edit-password"
        >
          <SecretInput
            id="edit-password"
            showLabel={t("popup.detail.showPassword")}
            hideLabel={t("popup.detail.hidePassword")}
            shown={revealed}
            onShownChange={setRevealed}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            readOnly={saving}
            autoFocus
            action={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground hover:text-foreground"
                aria-label={t("popup.add.generate")}
                title={t("popup.add.generate")}
                disabled={saving}
                onClick={() => void generate()}
              >
                <WandSparklesIcon />
              </Button>
            }
          />
          <PasswordStrengthMeter
            password={password}
            userInputs={[username, site]}
          />
        </FormField>
        {apple && (
          <FormField label={t("popup.edit.codeKey")} htmlFor="edit-code-key">
            <CodeKeyInput
              id="edit-code-key"
              value={codeKey}
              onChange={setCodeKey}
            />
          </FormField>
        )}
        {confirmsWithSystem(vault) && (
          <p className="text-xs text-muted-foreground">
            {t("popup.detail.updatePasswordAppleHint")}
          </p>
        )}
        {onOpenPasswords && !hasChange && (
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => void run(onOpenPasswords)}
          >
            <ExternalLinkIcon data-icon="inline-start" />
            {t("popup.detail.editInPasswordsApp")}
          </Button>
        )}
      </div>
      <Separator />
      <div className="flex gap-2 px-3 pt-2.5 pb-3">
        <Button
          type="button"
          variant="outline"
          className="flex-1"
          disabled={saving}
          onClick={onCancel}
        >
          {t("popup.edit.cancel")}
        </Button>
        <BusyButton
          type="submit"
          className="flex-1"
          busy={saving}
          disabled={!hasChange}
        >
          {t("popup.add.save")}
        </BusyButton>
      </div>
    </form>
  )
}
