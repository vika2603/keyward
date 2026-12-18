import { ArrowRightLeftIcon, DownloadIcon, ShieldCheckIcon } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import { type BatchConflictMode, callBackground } from "@/background/api"
import { BusyButton } from "@/components/keyward/busy-button"
import { vaultInfoOfAccount } from "@/components/keyward/configured-vaults"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { nestedFolderChoices } from "@/components/keyward/folder-tree"
import { notify, notifyError } from "@/components/keyward/notify"
import { SecretInput } from "@/components/keyward/secret-input"
import { VaultSelect } from "@/components/keyward/vault-select"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useAction } from "@/hooks/use-action"
import { t } from "@/lib/i18n"
import type { AccountSummary } from "@/lib/providers/bitwarden/bitwarden-provider"
import type { Folder, VaultInfo } from "@/lib/providers/types"
import {
  type BackupVerificationSummary,
  verifyVaultBackup,
} from "@/lib/vault-backup"
import { Card, Option, Section, useDialogOpening } from "./parts"

function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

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

/** Dialog for exporting an unlocked Bitwarden vault as a passphrase-encrypted JSON backup. */
function ExportBackupDialog({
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
      downloadTextFile(result.filename, result.content)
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
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            exportNow()
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("options.vaults.backup.dialogTitle")}</DialogTitle>
            <DialogDescription>
              {t("options.vaults.backup.dialogDescription")}
            </DialogDescription>
          </DialogHeader>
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
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              {t("options.sites.dialog.cancel")}
            </Button>
            <BusyButton
              type="submit"
              busy={busy}
              disabled={!canExport}
              icon={<DownloadIcon />}
            >
              {t("options.vaults.backup.export")}
            </BusyButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Dialog that verifies an encrypted backup JSON file and passphrase in memory. */
function VerifyBackupDialog({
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
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            verify()
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("options.vaults.backup.verifyTitle")}</DialogTitle>
            <DialogDescription>
              {t("options.vaults.backup.verifyDescription")}
            </DialogDescription>
          </DialogHeader>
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
            <Label htmlFor={inputId}>
              {t("options.vaults.backup.passphrase")}
            </Label>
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
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              {t("options.sites.dialog.cancel")}
            </Button>
            <BusyButton
              type="submit"
              busy={busy}
              disabled={!rawFile || !passphrase}
              icon={<ShieldCheckIcon />}
            >
              {t("options.vaults.backup.verify")}
            </BusyButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Dialog for batch migrating folders (or whole vaults) between unlocked Bitwarden accounts. */
function BatchMigrateDialog({
  open,
  vaults,
  onClose,
}: {
  open: boolean
  vaults: VaultInfo[]
  onClose: () => void
}) {
  const ids = useId()
  const [sourceId, setSourceId] = useState<string | null>(null)
  const [targetId, setTargetId] = useState<string | null>(null)
  const [folders, setFolders] = useState<Folder[]>([])
  const [folderId, setFolderId] = useState("all")
  const [includeSubfolders, setIncludeSubfolders] = useState(true)
  const [conflict, setConflict] = useState<BatchConflictMode>("skip")
  const [move, setMove] = useState(false)
  const [askingToMigrate, setAskingToMigrate] = useState(false)
  const { busy, run } = useAction()

  useDialogOpening(open ? true : null, () => {
    setSourceId(vaults[0]?.id ?? null)
    setTargetId(vaults[1]?.id ?? null)
    setFolderId("all")
    setIncludeSubfolders(true)
    setConflict("skip")
    setMove(false)
  })

  const activeSourceId =
    vaults.find((vault) => vault.id === sourceId)?.id ?? vaults[0]?.id ?? null
  const destinationVaults = vaults.filter(
    (vault) => vault.id !== activeSourceId,
  )
  const activeTargetId =
    destinationVaults.find((vault) => vault.id === targetId)?.id ??
    destinationVaults[0]?.id ??
    null

  useEffect(() => {
    if (!open || !activeSourceId) {
      setFolders([])
      return
    }
    let current = true
    callBackground("options.vaultFolders", { vaultId: activeSourceId }).then(
      (list) => {
        if (!current) return
        setFolders(list)
        setFolderId("all")
      },
      () => {
        if (current) setFolders([])
      },
    )
    return () => {
      current = false
    }
  }, [open, activeSourceId])

  const folderChoices = [
    { value: "all", label: t("options.vaults.migrate.allItems") },
    { value: "none", label: t("options.vaults.migrate.noFolder") },
    ...nestedFolderChoices(folders).map((folder) => ({
      value: folder.id,
      label: folder.label,
    })),
  ]
  const specificFolder = folderId !== "all" && folderId !== "none"
  const targetLabel =
    vaults.find((vault) => vault.id === activeTargetId)?.label ?? ""

  const runMigration = () => {
    if (!activeSourceId || !activeTargetId) return
    void run(async () => {
      const result = await callBackground("options.batchTransfer", {
        sourceVaultId: activeSourceId,
        targetVaultId: activeTargetId,
        folderId,
        includeSubfolders,
        conflict,
        move,
      })
      const counts = {
        created: result.created,
        updated: result.updated,
        skipped: result.skipped,
        failed: result.failed,
      }
      const kept = result.kept ?? 0
      const summary = move
        ? t("options.vaults.migrate.doneMove", {
            ...counts,
            moved: result.moved,
            kept,
          })
        : t("options.vaults.migrate.done", counts)
      const wentThrough = result.failed === 0 && kept === 0
      notify(summary, wentThrough ? "success" : "error")
      onClose()
    })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            // Skipping or saving copies loses nothing; moving or updating passwords asks first.
            if (move || conflict === "update") setAskingToMigrate(true)
            else runMigration()
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("options.vaults.migrate.title")}</DialogTitle>
            <DialogDescription>
              {t("options.vaults.migrate.description")}
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <Label>{t("options.vaults.migrate.source")}</Label>
              <VaultSelect
                vaults={vaults}
                value={activeSourceId}
                onChange={setSourceId}
                label={t("options.vaults.migrate.source")}
              />
            </Field>
            <Field>
              <Label>{t("options.vaults.migrate.destination")}</Label>
              <VaultSelect
                vaults={destinationVaults}
                value={activeTargetId}
                onChange={setTargetId}
                label={t("options.vaults.migrate.destination")}
              />
            </Field>
          </div>
          <Field>
            <Label>{t("options.vaults.migrate.folder")}</Label>
            <Select
              value={folderId}
              onValueChange={(value) => setFolderId(value ?? "all")}
              items={folderChoices}
            >
              <SelectTrigger
                className="w-full min-w-0"
                aria-label={t("options.vaults.migrate.folder")}
              >
                <SelectValue className="truncate" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {folderChoices.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          {specificFolder && (
            <label
              htmlFor={`${ids}-sub`}
              className="flex cursor-pointer items-center justify-between gap-3 text-sm"
            >
              <span>{t("options.vaults.migrate.includeSubfolders")}</span>
              <Switch
                id={`${ids}-sub`}
                checked={includeSubfolders}
                disabled={busy}
                onCheckedChange={setIncludeSubfolders}
              />
            </label>
          )}
          <Field>
            <Label>{t("options.vaults.migrate.conflict")}</Label>
            <Tabs
              value={conflict}
              onValueChange={(value) => {
                if (
                  value === "skip" ||
                  value === "update" ||
                  value === "create"
                )
                  setConflict(value)
              }}
            >
              <TabsList className="w-full">
                <TabsTrigger value="skip" disabled={busy}>
                  {t("options.vaults.migrate.skip")}
                </TabsTrigger>
                <TabsTrigger value="update" disabled={busy}>
                  {t("options.vaults.migrate.update")}
                </TabsTrigger>
                <TabsTrigger value="create" disabled={busy}>
                  {t("options.vaults.migrate.create")}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </Field>
          <label
            htmlFor={`${ids}-move`}
            className="flex cursor-pointer items-center justify-between gap-3 text-sm"
          >
            <span>{t("options.vaults.migrate.move")}</span>
            <Switch
              id={`${ids}-move`}
              checked={move}
              disabled={busy}
              onCheckedChange={setMove}
            />
          </label>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              {t("options.sites.dialog.cancel")}
            </Button>
            <BusyButton
              type="submit"
              busy={busy}
              disabled={!activeSourceId || !activeTargetId}
              icon={<ArrowRightLeftIcon />}
            >
              {busy
                ? t("options.vaults.migrate.running")
                : t("options.vaults.migrate.start")}
            </BusyButton>
          </DialogFooter>
        </form>
        <ConfirmDialog
          open={askingToMigrate}
          title={t("options.vaults.migrate.confirmTitle", {
            vault: targetLabel,
          })}
          description={migrationEffect(move, conflict, targetLabel)}
          confirmLabel={t("options.vaults.migrate.start")}
          onClose={() => setAskingToMigrate(false)}
          onConfirm={runMigration}
        />
      </DialogContent>
    </Dialog>
  )
}

/** What a migration that moves its items or updates passwords does beyond copying, for its confirmation. */
function migrationEffect(
  move: boolean,
  conflict: BatchConflictMode,
  vault: string,
): string {
  const updates = conflict === "update"
  if (move && updates)
    return t("options.vaults.migrate.confirmMoveAndUpdate", { vault })
  if (move) return t("options.vaults.migrate.confirmMove")
  return t("options.vaults.migrate.confirmUpdate", { vault })
}

/** Backup and batch folder migration tools for unlocked Bitwarden accounts. */
export function VaultToolsSection({
  accounts,
}: {
  accounts: readonly AccountSummary[]
}) {
  const unlocked = accounts
    .filter((account) => account.unlocked)
    .map(vaultInfoOfAccount)
  const [exportOpen, setExportOpen] = useState(false)
  const [verifyOpen, setVerifyOpen] = useState(false)
  const [migrateOpen, setMigrateOpen] = useState(false)

  if (accounts.length === 0) return null

  return (
    <>
      <Section title={t("options.vaults.tools.title")}>
        <Card>
          <Option
            name={t("options.vaults.backup.name")}
            description={
              unlocked.length > 0
                ? t("options.vaults.backup.description")
                : t("options.vaults.tools.needUnlocked")
            }
          >
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setVerifyOpen(true)}
              >
                <ShieldCheckIcon />
                {t("options.vaults.backup.verify")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={unlocked.length === 0}
                onClick={() => setExportOpen(true)}
              >
                <DownloadIcon />
                {t("options.vaults.backup.export")}
              </Button>
            </div>
          </Option>
          {accounts.length >= 2 && (
            <Option
              name={t("options.vaults.migrate.name")}
              description={
                unlocked.length >= 2
                  ? t("options.vaults.migrate.description")
                  : t("options.vaults.tools.needTwoUnlocked")
              }
            >
              <Button
                variant="outline"
                size="sm"
                disabled={unlocked.length < 2}
                onClick={() => setMigrateOpen(true)}
              >
                <ArrowRightLeftIcon />
                {t("options.vaults.migrate.button")}
              </Button>
            </Option>
          )}
        </Card>
      </Section>
      <ExportBackupDialog
        open={exportOpen}
        vaults={unlocked}
        onClose={() => setExportOpen(false)}
      />
      <VerifyBackupDialog
        open={verifyOpen}
        onClose={() => setVerifyOpen(false)}
      />
      <BatchMigrateDialog
        open={migrateOpen}
        vaults={unlocked}
        onClose={() => setMigrateOpen(false)}
      />
    </>
  )
}
