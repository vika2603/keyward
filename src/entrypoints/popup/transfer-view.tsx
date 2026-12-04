import { ArrowRightLeftIcon, InfoIcon } from "lucide-react"
import { useEffect, useId, useState } from "react"
import {
  callBackground,
  type TransferOmittedField,
  type TransferTarget,
} from "@/background/api"
import { BrandIcon, vaultLabel } from "@/components/keyward/brand-icon"
import { FormField } from "@/components/keyward/form-field"
import { NoteIcon } from "@/components/keyward/note-icon"
import { notify, notifyError } from "@/components/keyward/notify"
import { SiteIcon } from "@/components/keyward/site-icon"
import { VaultSelect } from "@/components/keyward/vault-select"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { type MessageKey, t } from "@/lib/i18n"
import type {
  LoginSummary,
  NoteSummary,
  VaultInfo,
} from "@/lib/providers/types"
import { BackHeader } from "./header"
import { FolderSelectField } from "./item-organization-fields"

const OMITTED_FIELD_KEYS: Record<TransferOmittedField, MessageKey> = {
  notes: "popup.transfer.omitted.notes",
  customFields: "popup.transfer.omitted.customFields",
  extraUris: "popup.transfer.omitted.extraUris",
  totp: "popup.transfer.omitted.totp",
  passkeys: "popup.transfer.omitted.passkeys",
}

function submitActionLabel(
  target: TransferTarget,
  conflict: "create" | "update",
  move: boolean,
): string {
  const vault = vaultLabel(target.vault)
  if (move && target.canMove) return t("popup.transfer.moveAction", { vault })
  const willUpdate =
    target.existing !== null &&
    (target.vault.kind === "apple" ||
      (conflict === "update" && target.existing.editable))
  if (willUpdate) return t("popup.transfer.updateAction", { vault })
  return t("popup.transfer.copyAction", { vault })
}

/** Transfers a login from one ready vault to another: copy, update an existing match, or move. */
export function TransferView({
  vault,
  login,
  onBack,
  onMoved,
}: {
  vault: VaultInfo
  login: LoginSummary
  onBack: () => void
  onMoved: () => void
}) {
  const moveId = useId()
  const totpId = useId()
  const { data, error } = useBackgroundQuery(
    "popup.transferTargets",
    { vaultId: vault.id, loginId: login.id },
    { onError: notifyError },
  )
  const loading = data === null && error === null
  const targets = data?.targets ?? []
  const [targetVaultId, setTargetVaultId] = useState<string | null>(null)
  const [conflict, setConflict] = useState<"create" | "update">("update")
  const [move, setMove] = useState(false)
  const [importTotp, setImportTotp] = useState(true)
  const [folderId, setFolderId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const selected =
    targets.find((candidate) => candidate.vault.id === targetVaultId) ??
    targets[0] ??
    null
  const activeTargetId = selected?.vault.id ?? null

  useEffect(() => {
    if (!selected) return
    setConflict(selected.existing?.editable ? "update" : "create")
    setMove(false)
    setImportTotp(selected.canImportTotp === true)
    setFolderId(null)
  }, [selected])

  const effectiveConflict: "create" | "update" = (() => {
    if (!selected?.existing) return "create"
    if (selected.vault.kind === "apple") return "update"
    if (!selected.existing.editable) return "create"
    return conflict
  })()

  const showFolderPicker =
    selected?.vault.kind === "bitwarden" && effectiveConflict === "create"
  const canMoveNow = Boolean(
    selected?.canMove && effectiveConflict === "create",
  )
  const { data: targetGroups } = useBackgroundQuery(
    "popup.groups",
    { vaultId: activeTargetId ?? "" },
    { enabled: showFolderPicker && activeTargetId !== null },
  )

  const submit = async () => {
    if (!selected || busy) return
    setBusy(true)
    try {
      const result = await callBackground("popup.transferLogin", {
        sourceVaultId: vault.id,
        loginId: login.id,
        targetVaultId: selected.vault.id,
        conflict: effectiveConflict,
        move: move && canMoveNow,
        folderId: showFolderPicker ? folderId : null,
        importTotp: selected.canImportTotp === true && importTotp,
      })
      const targetName = vaultLabel(selected.vault)
      if (result.moved) {
        notify(t("popup.transfer.moved", { vault: targetName }))
        onMoved()
        return
      }
      notify(
        result.outcome === "updated"
          ? t("popup.transfer.updated", { vault: targetName })
          : t("popup.transfer.copied", { vault: targetName }),
      )
      onBack()
    } catch (transferError) {
      notifyError(transferError)
      setBusy(false)
    }
  }

  const visibleOmitted = (selected?.omittedFields ?? []).filter(
    (field) => !(field === "totp" && selected?.canImportTotp && importTotp),
  )
  const hints: string[] = []
  if (visibleOmitted.length > 0) {
    const fields = visibleOmitted
      .map((field) => t(OMITTED_FIELD_KEYS[field]))
      .join(", ")
    hints.push(t("popup.transfer.omittedNotice", { fields }))
  }
  if (vault.kind === "apple") hints.push(t("popup.transfer.appleTouchIdHint"))
  if (selected?.vault.kind === "apple")
    hints.push(t("popup.transfer.appleConfirmHint"))

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BackHeader
        focusTitle
        title={t("popup.transfer.title")}
        onBack={onBack}
      />
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto bg-canvas p-3">
          <div className="flex items-center gap-3 rounded-xl border border-border/80 bg-card px-3 py-2.5 shadow-2xs">
            <SiteIcon
              host={login.host}
              text={login.title}
              className="size-9 rounded-lg text-sm"
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{login.title}</div>
              <div className="truncate text-xs text-muted-foreground">
                {login.username || t("common.noUsername")}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
              <BrandIcon kind={vault.kind} className="size-3.5" />
              <span className="max-w-24 truncate">{vaultLabel(vault)}</span>
            </div>
          </div>

          {loading && <Skeleton className="h-24 w-full rounded-xl" />}

          {!loading && targets.length === 0 && (
            <p className="rounded-xl border border-border/80 bg-card px-3 py-4 text-center text-sm text-muted-foreground">
              {t("popup.transfer.noTargets")}
            </p>
          )}

          {selected && (
            <>
              <FormField label={t("popup.transfer.destination")}>
                <VaultSelect
                  vaults={targets.map((candidate) => candidate.vault)}
                  value={activeTargetId}
                  onChange={setTargetVaultId}
                  label={t("popup.transfer.destination")}
                />
              </FormField>

              {selected.existing && selected.vault.kind === "bitwarden" && (
                <div className="flex flex-col gap-2 rounded-xl border border-border/80 bg-card p-3 shadow-2xs">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("popup.transfer.existingTitle")}
                  </span>
                  {selected.existing.editable ? (
                    <Tabs
                      value={conflict}
                      onValueChange={(value) => {
                        if (value === "update" || value === "create")
                          setConflict(value)
                      }}
                    >
                      <TabsList className="w-full">
                        <TabsTrigger value="update" disabled={busy}>
                          {t("popup.transfer.existingUpdate")}
                        </TabsTrigger>
                        <TabsTrigger value="create" disabled={busy}>
                          {t("popup.transfer.existingCreate")}
                        </TabsTrigger>
                      </TabsList>
                    </Tabs>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {t("popup.transfer.existingReadOnlyHint")}
                    </p>
                  )}
                </div>
              )}

              {selected.existing && selected.vault.kind === "apple" && (
                <p className="rounded-xl border border-border/80 bg-card px-3 py-2.5 text-xs text-muted-foreground shadow-2xs">
                  {t("popup.transfer.existingAppleHint")}
                </p>
              )}

              {showFolderPicker && targetGroups && (
                <FolderSelectField
                  folders={targetGroups.folders}
                  value={folderId}
                  onChange={setFolderId}
                />
              )}

              {selected.canImportTotp && (
                <label
                  htmlFor={totpId}
                  className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border/80 bg-card px-3 py-2.5 shadow-2xs"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium">
                      {t("popup.transfer.importTotpLabel")}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {t("popup.transfer.importTotpHint")}
                    </div>
                  </div>
                  <Switch
                    id={totpId}
                    checked={importTotp}
                    disabled={busy}
                    onCheckedChange={setImportTotp}
                  />
                </label>
              )}

              {canMoveNow && (
                <label
                  htmlFor={moveId}
                  className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border/80 bg-card px-3 py-2.5 shadow-2xs"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium">
                      {t("popup.transfer.moveLabel")}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {t("popup.transfer.moveHint")}
                    </div>
                  </div>
                  <Switch
                    id={moveId}
                    checked={move}
                    disabled={busy}
                    onCheckedChange={setMove}
                  />
                </label>
              )}

              {hints.length > 0 && (
                <div className="flex items-start gap-2 rounded-xl border border-border/80 bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
                  <InfoIcon className="mt-0.5 size-3.5 shrink-0" />
                  <div className="flex flex-col gap-1">
                    {hints.map((hint) => (
                      <p key={hint}>{hint}</p>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t bg-background p-3">
          <Button type="button" variant="outline" onClick={onBack}>
            {t("popup.edit.cancel")}
          </Button>
          <Button
            type="submit"
            disabled={!selected || busy}
            className="min-w-0 shrink"
          >
            <ArrowRightLeftIcon />
            <span className="truncate">
              {selected
                ? submitActionLabel(
                    selected,
                    effectiveConflict,
                    move && canMoveNow,
                  )
                : t("popup.transfer.title")}
            </span>
          </Button>
        </div>
      </form>
    </div>
  )
}

function noteSubmitLabel(
  selected: { vault: VaultInfo; canMove: boolean } | null,
  move: boolean,
): string {
  if (!selected) return t("popup.transfer.noteTitle")
  const vault = vaultLabel(selected.vault)
  if (move && selected.canMove) return t("popup.transfer.moveAction", { vault })
  return t("popup.transfer.copyAction", { vault })
}

/** Transfers a secure note from one ready Bitwarden vault to another. */
export function TransferNoteView({
  vault,
  note,
  onBack,
  onMoved,
}: {
  vault: VaultInfo
  note: NoteSummary
  onBack: () => void
  onMoved: () => void
}) {
  const moveId = useId()
  const { data, error } = useBackgroundQuery(
    "popup.transferNoteTargets",
    { vaultId: vault.id, noteId: note.id },
    { onError: notifyError },
  )
  const loading = data === null && error === null
  const targets = data?.targets ?? []
  const [targetVaultId, setTargetVaultId] = useState<string | null>(null)
  const [move, setMove] = useState(false)
  const [folderId, setFolderId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const selected =
    targets.find((candidate) => candidate.vault.id === targetVaultId) ??
    targets[0] ??
    null
  const activeTargetId = selected?.vault.id ?? null

  useEffect(() => {
    if (!selected) return
    setMove(false)
    setFolderId(null)
  }, [selected])

  const { data: targetGroups } = useBackgroundQuery(
    "popup.groups",
    { vaultId: activeTargetId ?? "" },
    { enabled: activeTargetId !== null },
  )

  const submit = async () => {
    if (!selected || busy) return
    setBusy(true)
    try {
      const result = await callBackground("popup.transferNote", {
        sourceVaultId: vault.id,
        noteId: note.id,
        targetVaultId: selected.vault.id,
        move: move && selected.canMove,
        folderId,
      })
      const targetName = vaultLabel(selected.vault)
      if (result.moved) {
        notify(t("popup.transfer.moved", { vault: targetName }))
        onMoved()
        return
      }
      notify(t("popup.transfer.copied", { vault: targetName }))
      onBack()
    } catch (transferError) {
      notifyError(transferError)
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BackHeader
        focusTitle
        title={t("popup.transfer.noteTitle")}
        onBack={onBack}
      />
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto bg-canvas p-3">
          <div className="flex items-center gap-3 rounded-xl border border-border/80 bg-card px-3 py-2.5 shadow-2xs">
            <NoteIcon className="size-9 rounded-lg" />
            <div className="min-w-0 flex-1 truncate text-sm font-medium">
              {note.name}
            </div>
            <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
              <BrandIcon kind={vault.kind} className="size-3.5" />
              <span className="max-w-24 truncate">{vaultLabel(vault)}</span>
            </div>
          </div>

          {loading && <Skeleton className="h-24 w-full rounded-xl" />}

          {!loading && targets.length === 0 && (
            <p className="rounded-xl border border-border/80 bg-card px-3 py-4 text-center text-sm text-muted-foreground">
              {t("popup.transfer.noNoteTargets")}
            </p>
          )}

          {selected && (
            <>
              <FormField label={t("popup.transfer.destination")}>
                <VaultSelect
                  vaults={targets.map((candidate) => candidate.vault)}
                  value={activeTargetId}
                  onChange={setTargetVaultId}
                  label={t("popup.transfer.destination")}
                />
              </FormField>

              {targetGroups && (
                <FolderSelectField
                  folders={targetGroups.folders}
                  value={folderId}
                  onChange={setFolderId}
                />
              )}

              {selected.canMove && (
                <label
                  htmlFor={moveId}
                  className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border/80 bg-card px-3 py-2.5 shadow-2xs"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium">
                      {t("popup.transfer.moveLabel")}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {t("popup.transfer.moveNoteHint")}
                    </div>
                  </div>
                  <Switch
                    id={moveId}
                    checked={move}
                    disabled={busy}
                    onCheckedChange={setMove}
                  />
                </label>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t bg-background p-3">
          <Button type="button" variant="outline" onClick={onBack}>
            {t("popup.edit.cancel")}
          </Button>
          <Button
            type="submit"
            disabled={!selected || busy}
            className="min-w-0 shrink"
          >
            <ArrowRightLeftIcon />
            <span className="truncate">{noteSubmitLabel(selected, move)}</span>
          </Button>
        </div>
      </form>
    </div>
  )
}
