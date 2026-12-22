import { ShieldCheckIcon } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import { notify, notifyError } from "@/components/keyward/notify"
import { SecretInput } from "@/components/keyward/secret-input"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { useAction } from "@/hooks/use-action"
import { t } from "@/lib/i18n"
import {
  type BackupVerificationSummary,
  verifyVaultBackup,
} from "@/lib/vault-backup"
import { VaultToolDialog } from "./vault-tool-dialog"

/** What a backup file holds, or null when it is not a backup or the passphrase does not open it. */
async function backupSummaryOf(
  rawFile: string,
  passphrase: string,
): Promise<BackupVerificationSummary | null> {
  try {
    return await verifyVaultBackup(JSON.parse(rawFile), passphrase)
  } catch {
    return null
  }
}

/** Dialog that verifies an encrypted backup JSON file and passphrase in memory. */
export function VerifyBackupDialog({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const inputId = useId()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const fileRequest = useRef(0)
  const [rawFile, setRawFile] = useState<string | null>(null)
  const [fileName, setFileName] = useState("")
  const [passphrase, setPassphrase] = useState("")
  /** What the last check found; a failed check shows as a toast. */
  const [verified, setVerified] = useState<string | null>(null)
  const { busy, run } = useAction()

  useEffect(() => {
    if (open) return
    fileRequest.current++
    setRawFile(null)
    setFileName("")
    setPassphrase("")
    setVerified(null)
  }, [open])

  const verify = () => {
    if (!rawFile || !passphrase) return
    void run(async () => {
      setVerified(null)
      const summary = await backupSummaryOf(rawFile, passphrase)
      if (!summary) {
        notify(t("options.vaults.backup.verifyFailed"), "error")
        return
      }
      setVerified(
        t("options.vaults.backup.verified", {
          vault: summary.vaultLabel,
          logins: summary.loginCount,
          notes: summary.noteCount,
          folders: summary.folderCount,
        }),
      )
    })
  }

  return (
    <VaultToolDialog
      open={open}
      onClose={onClose}
      busy={busy}
      title={t("options.vaults.backup.verifyTitle")}
      description={t("options.vaults.backup.verifyDescription")}
      onSubmit={verify}
      disabled={!rawFile || !passphrase}
      submitLabel={t("options.vaults.backup.verify")}
      icon={<ShieldCheckIcon />}
    >
      <Field>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (!file) return
            event.currentTarget.value = ""
            const request = ++fileRequest.current
            setRawFile(null)
            setFileName(file.name)
            setVerified(null)
            void file.text().then(
              (text) => {
                if (request === fileRequest.current) setRawFile(text)
              },
              (error) => {
                if (request === fileRequest.current) notifyError(error)
              },
            )
          }}
        />
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
          >
            {t("options.vaults.backup.chooseFile")}
          </Button>
          {fileName && (
            <span
              title={fileName}
              className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
            >
              {fileName}
            </span>
          )}
        </div>
      </Field>
      <Field>
        <Label htmlFor={inputId}>{t("options.vaults.backup.passphrase")}</Label>
        <SecretInput
          id={inputId}
          value={passphrase}
          onChange={(event) => {
            setPassphrase(event.target.value)
            setVerified(null)
          }}
          readOnly={busy}
        />
      </Field>
      {verified && (
        <p
          role="status"
          className="text-sm text-success [overflow-wrap:anywhere]"
        >
          {verified}
        </p>
      )}
    </VaultToolDialog>
  )
}
