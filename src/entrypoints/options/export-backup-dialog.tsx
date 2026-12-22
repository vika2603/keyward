import { DownloadIcon } from "lucide-react"
import { useId, useState } from "react"
import { callBackground } from "@/background/api"
import { notify } from "@/components/keyward/notify"
import { SecretInput } from "@/components/keyward/secret-input"
import { VaultSelect } from "@/components/keyward/vault-select"
import { Field } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { useAction } from "@/hooks/use-action"
import { t } from "@/lib/i18n"
import type { VaultInfo } from "@/lib/providers/types"
import { downloadBlob } from "./download-blob"
import { useDialogOpening } from "./parts"
import { VaultToolDialog } from "./vault-tool-dialog"

/** Dialog for exporting an unlocked Bitwarden vault as a passphrase-encrypted JSON backup. */
export function ExportBackupDialog({
  open,
  vaults,
  onClose,
}: {
  open: boolean
  vaults: VaultInfo[]
  onClose: () => void
}) {
  const ids = useId()
  const [vaultId, setVaultId] = useState<string | null>(null)
  const [passphrase, setPassphrase] = useState("")
  const [confirmPassphrase, setConfirmPassphrase] = useState("")
  const { busy, run } = useAction()

  useDialogOpening(open ? true : null, () => {
    setVaultId(vaults[0]?.id ?? null)
    setPassphrase("")
    setConfirmPassphrase("")
  })

  const activeVaultId =
    vaults.find((vault) => vault.id === vaultId)?.id ?? vaults[0]?.id ?? null
  const tooShort = passphrase.length > 0 && passphrase.length < 8
  const mismatch =
    confirmPassphrase.length > 0 && passphrase !== confirmPassphrase
  const canExport =
    activeVaultId !== null &&
    passphrase.length >= 8 &&
    passphrase === confirmPassphrase

  const exportNow = () => {
    if (!canExport || !activeVaultId) return
    void run(async () => {
      const result = await callBackground("options.exportEncryptedBackup", {
        vaultId: activeVaultId,
        passphrase,
      })
      downloadBlob(
        result.filename,
        new Blob([result.content], { type: "application/json;charset=utf-8" }),
        1000,
      )
      notify(
        t("options.vaults.backup.exported", {
          logins: result.loginCount,
          notes: result.noteCount,
        }),
        "success",
      )
      onClose()
    })
  }

  return (
    <VaultToolDialog
      open={open}
      onClose={onClose}
      busy={busy}
      title={t("options.vaults.backup.dialogTitle")}
      description={t("options.vaults.backup.dialogDescription")}
      onSubmit={exportNow}
      disabled={!canExport}
      submitLabel={t("options.vaults.backup.export")}
      icon={<DownloadIcon />}
    >
      <Field>
        <Label>{t("options.vaults.backup.vault")}</Label>
        <VaultSelect
          vaults={vaults}
          value={activeVaultId}
          onChange={setVaultId}
          label={t("options.vaults.backup.vault")}
        />
      </Field>
      <Field>
        <Label htmlFor={`${ids}-pass`}>
          {t("options.vaults.backup.passphrase")}
        </Label>
        <SecretInput
          id={`${ids}-pass`}
          value={passphrase}
          onChange={(event) => setPassphrase(event.target.value)}
          readOnly={busy}
          aria-invalid={tooShort || undefined}
          aria-describedby={tooShort ? `${ids}-too-short` : undefined}
          autoFocus
        />
        {tooShort && (
          <p id={`${ids}-too-short`} className="text-xs text-destructive">
            {t("options.vaults.backup.tooShort")}
          </p>
        )}
      </Field>
      <Field>
        <Label htmlFor={`${ids}-confirm`}>
          {t("options.vaults.backup.confirmPassphrase")}
        </Label>
        <SecretInput
          id={`${ids}-confirm`}
          value={confirmPassphrase}
          onChange={(event) => setConfirmPassphrase(event.target.value)}
          readOnly={busy}
          aria-invalid={mismatch || undefined}
          aria-describedby={mismatch ? `${ids}-mismatch` : undefined}
        />
        {mismatch && (
          <p id={`${ids}-mismatch`} className="text-xs text-destructive">
            {t("options.vaults.backup.mismatch")}
          </p>
        )}
      </Field>
    </VaultToolDialog>
  )
}
