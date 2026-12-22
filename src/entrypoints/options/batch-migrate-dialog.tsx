import { ArrowRightLeftIcon } from "lucide-react"
import { useEffect, useId, useState } from "react"
import { type BatchConflictMode, callBackground } from "@/background/api"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { nestedFolderChoices } from "@/components/keyward/folder-tree"
import { notify } from "@/components/keyward/notify"
import { VaultSelect } from "@/components/keyward/vault-select"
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
import type { Folder, VaultInfo } from "@/lib/providers/types"
import { useDialogOpening } from "./parts"
import { VaultToolDialog } from "./vault-tool-dialog"

/** Dialog for batch migrating folders (or whole vaults) between unlocked Bitwarden accounts. */
export function BatchMigrateDialog({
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

  const requestMigration = () => {
    // Moving or updating passwords needs confirmation before the first write.
    if (move || conflict === "update") setAskingToMigrate(true)
    else runMigration()
  }

  return (
    <VaultToolDialog
      open={open}
      onClose={onClose}
      busy={busy}
      title={t("options.vaults.migrate.title")}
      description={t("options.vaults.migrate.description")}
      onSubmit={requestMigration}
      disabled={!activeSourceId || !activeTargetId}
      submitLabel={
        busy
          ? t("options.vaults.migrate.running")
          : t("options.vaults.migrate.start")
      }
      icon={<ArrowRightLeftIcon />}
      confirmation={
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
      }
    >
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
            if (value === "skip" || value === "update" || value === "create")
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
    </VaultToolDialog>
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
