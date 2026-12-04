import { ArrowRightLeftIcon, InfoIcon } from "lucide-react"
import { type ReactNode, useEffect, useId, useState } from "react"
import { callBackground, type TransferTarget } from "@/background/api"
import { BrandIcon, vaultLabel } from "@/components/keyward/brand-icon"
import { BusyButton } from "@/components/keyward/busy-button"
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
import { t } from "@/lib/i18n"
import type {
  LoginSummary,
  NoteSummary,
  VaultInfo,
} from "@/lib/providers/types"
import { BackHeader } from "./header"
import { FolderSelectField } from "./item-organization-fields"
import {
  existingChoiceOf,
  submitActionLabel,
  type TransferConflict,
  transferNotices,
} from "./transfer-choice"
import { useChosenTarget, useTransferTarget } from "./use-transfer-target"

/** A switch with its name and what it does, as a card of the transfer form. */
function SwitchCard({
  label,
  hint,
  checked,
  disabled,
  onCheckedChange,
}: {
  label: string
  hint: string
  checked: boolean
  disabled: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  const id = useId()
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border/80 bg-card px-3 py-2.5 shadow-2xs"
    >
      <div className="min-w-0">
        <div className="text-sm font-medium">{label}</div>
        <div className="text-xs text-muted-foreground">{hint}</div>
      </div>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
      />
    </label>
  )
}

/** The item being transferred, beside the vault it is in. */
function SourceCard({
  vault,
  icon,
  children,
}: {
  vault: VaultInfo
  icon: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border/80 bg-card px-3 py-2.5 shadow-2xs">
      {icon}
      {children}
      <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        <BrandIcon kind={vault.kind} className="size-3.5" />
        <span className="max-w-24 truncate">{vaultLabel(vault)}</span>
      </div>
    </div>
  )
}

/** Says there is no vault to transfer to. */
function NoTargets({ text }: { text: string }) {
  return (
    <p className="rounded-xl border border-border/80 bg-card px-3 py-4 text-center text-sm text-muted-foreground">
      {text}
    </p>
  )
}

/** The target's login for the same site and user name, and what the transfer does with it. */
function ExistingLoginCard({
  target,
  conflict,
  disabled,
  onConflictChange,
}: {
  target: TransferTarget
  conflict: TransferConflict
  disabled: boolean
  onConflictChange: (conflict: TransferConflict) => void
}) {
  const choice = existingChoiceOf(target)
  if (choice === null) return null
  if (choice === "replace")
    return (
      <p className="rounded-xl border border-border/80 bg-card px-3 py-2.5 text-xs text-muted-foreground shadow-2xs">
        {t("popup.transfer.existingAppleHint")}
      </p>
    )
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border/80 bg-card p-3 shadow-2xs">
      <span className="text-xs font-medium text-muted-foreground">
        {t("popup.transfer.existingTitle")}
      </span>
      {choice === "choose" ? (
        <Tabs
          value={conflict}
          onValueChange={(value) => {
            if (value === "update" || value === "create")
              onConflictChange(value)
          }}
        >
          <TabsList className="w-full">
            <TabsTrigger value="update" disabled={disabled}>
              {t("popup.transfer.existingUpdate")}
            </TabsTrigger>
            <TabsTrigger value="create" disabled={disabled}>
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
  )
}

/** What the user should know before transferring, as a list beside an info mark. */
function TransferNotices({ notices }: { notices: readonly string[] }) {
  if (notices.length === 0) return null
  return (
    <div className="flex items-start gap-2 rounded-xl border border-border/80 bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
      <InfoIcon className="mt-0.5 size-3.5 shrink-0" />
      <div className="flex flex-col gap-1">
        {notices.map((notice) => (
          <p key={notice}>{notice}</p>
        ))}
      </div>
    </div>
  )
}

/** Cancel, and the button that runs the transfer, named for what it will do. */
function TransferFooter({
  submitLabel,
  canSubmit,
  busy,
  onCancel,
}: {
  submitLabel: string
  canSubmit: boolean
  busy: boolean
  onCancel: () => void
}) {
  return (
    <div className="flex items-center justify-end gap-2 border-t bg-background p-3">
      <Button type="button" variant="outline" onClick={onCancel}>
        {t("popup.edit.cancel")}
      </Button>
      <BusyButton
        type="submit"
        busy={busy}
        disabled={!canSubmit}
        icon={<ArrowRightLeftIcon />}
        className="min-w-0 shrink"
      >
        <span className="truncate">{submitLabel}</span>
      </BusyButton>
    </div>
  )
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
  const choice = useTransferTarget(vault.id, login.id)
  const { selected } = choice
  const [busy, setBusy] = useState(false)
  const { data: targetGroups } = useBackgroundQuery(
    "popup.groups",
    { vaultId: selected?.vault.id ?? "" },
    { enabled: choice.showsFolders },
  )

  const submit = async () => {
    if (!selected || busy) return
    setBusy(true)
    try {
      const result = await callBackground("popup.transferLogin", {
        sourceVaultId: vault.id,
        loginId: login.id,
        targetVaultId: selected.vault.id,
        conflict: choice.conflict,
        move: choice.move,
        folderId: choice.folderId,
        importTotp: choice.importTotp,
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
          <SourceCard
            vault={vault}
            icon={
              <SiteIcon
                host={login.host}
                text={login.title}
                className="size-9 rounded-lg text-sm"
              />
            }
          >
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{login.title}</div>
              <div className="truncate text-xs text-muted-foreground">
                {login.username || t("common.noUsername")}
              </div>
            </div>
          </SourceCard>

          {choice.loading && <Skeleton className="h-24 w-full rounded-xl" />}

          {!choice.loading && choice.targets.length === 0 && (
            <NoTargets text={t("popup.transfer.noTargets")} />
          )}

          {selected && (
            <>
              <FormField label={t("popup.transfer.destination")}>
                <VaultSelect
                  vaults={choice.targets.map((candidate) => candidate.vault)}
                  value={selected.vault.id}
                  onChange={choice.select}
                  label={t("popup.transfer.destination")}
                />
              </FormField>

              <ExistingLoginCard
                target={selected}
                conflict={choice.chosenConflict}
                disabled={busy}
                onConflictChange={choice.setConflict}
              />

              {choice.showsFolders && targetGroups && (
                <FolderSelectField
                  folders={targetGroups.folders}
                  value={choice.folderId}
                  onChange={choice.setFolderId}
                />
              )}

              {selected.canImportTotp && (
                <SwitchCard
                  label={t("popup.transfer.importTotpLabel")}
                  hint={t("popup.transfer.importTotpHint")}
                  checked={choice.importTotp}
                  disabled={busy}
                  onCheckedChange={choice.setImportTotp}
                />
              )}

              {choice.canMove && (
                <SwitchCard
                  label={t("popup.transfer.moveLabel")}
                  hint={t("popup.transfer.moveHint")}
                  checked={choice.move}
                  disabled={busy}
                  onCheckedChange={choice.setMove}
                />
              )}

              <TransferNotices
                notices={transferNotices(vault, selected, choice.importTotp)}
              />
            </>
          )}
        </div>

        <TransferFooter
          submitLabel={
            selected
              ? submitActionLabel(selected, choice.conflict, choice.move)
              : t("popup.transfer.title")
          }
          canSubmit={selected !== null}
          busy={busy}
          onCancel={onBack}
        />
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
  const { data, error } = useBackgroundQuery(
    "popup.transferNoteTargets",
    { vaultId: vault.id, noteId: note.id },
    { onError: notifyError },
  )
  const loading = data === null && error === null
  const targets = data?.targets ?? []
  const { selected, select } = useChosenTarget(targets)
  const [move, setMove] = useState(false)
  const [folderId, setFolderId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!selected) return
    setMove(false)
    setFolderId(null)
  }, [selected])

  const { data: targetGroups } = useBackgroundQuery(
    "popup.groups",
    { vaultId: selected?.vault.id ?? "" },
    { enabled: selected !== null },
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
          <SourceCard
            vault={vault}
            icon={<NoteIcon className="size-9 rounded-lg" />}
          >
            <div className="min-w-0 flex-1 truncate text-sm font-medium">
              {note.name}
            </div>
          </SourceCard>

          {loading && <Skeleton className="h-24 w-full rounded-xl" />}

          {!loading && targets.length === 0 && (
            <NoTargets text={t("popup.transfer.noNoteTargets")} />
          )}

          {selected && (
            <>
              <FormField label={t("popup.transfer.destination")}>
                <VaultSelect
                  vaults={targets.map((candidate) => candidate.vault)}
                  value={selected.vault.id}
                  onChange={select}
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
                <SwitchCard
                  label={t("popup.transfer.moveLabel")}
                  hint={t("popup.transfer.moveNoteHint")}
                  checked={move}
                  disabled={busy}
                  onCheckedChange={setMove}
                />
              )}
            </>
          )}
        </div>

        <TransferFooter
          submitLabel={noteSubmitLabel(selected, move)}
          canSubmit={selected !== null}
          busy={busy}
          onCancel={onBack}
        />
      </form>
    </div>
  )
}
