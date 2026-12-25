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
import { useAction } from "@/hooks/use-action"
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
  // The whole card toggles the switch, whose name is the title alone, with the hint described.
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border/80 bg-card px-3 py-2.5 shadow-2xs"
    >
      <div className="min-w-0">
        <div id={`${id}-label`} className="text-sm font-medium">
          {label}
        </div>
        <div id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </div>
      </div>
      <Switch
        id={id}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint`}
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
    <div className="flex items-start gap-2 rounded-xl border border-border/80 bg-card px-3 py-2.5 text-xs text-muted-foreground">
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
    <div className="flex items-center justify-end gap-2 border-t bg-background px-4 py-3">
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

/**
 * A transfer view: the header, the item beside its vault, the form's own fields, and the footer
 * whose button submits the form.
 */
function TransferFrame({
  title,
  source,
  submitLabel,
  canSubmit,
  busy,
  onBack,
  onSubmit,
  children,
}: {
  title: string
  source: ReactNode
  submitLabel: string
  canSubmit: boolean
  busy: boolean
  onBack: () => void
  onSubmit: () => void
  children: ReactNode
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BackHeader focusTitle title={title} onBack={onBack} />
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto bg-canvas px-4 py-3">
          {source}
          {children}
        </div>
        <TransferFooter
          submitLabel={submitLabel}
          canSubmit={canSubmit}
          busy={busy}
          onCancel={onBack}
        />
      </form>
    </div>
  )
}

/**
 * Says where the item went and leaves the view: to the list when the item moved, as it is gone
 * from its vault, and back to the item otherwise, as when its original could not be moved to the
 * trash.
 */
function finishTransfer(
  target: VaultInfo,
  result: {
    moved: boolean
    outcome?: "created" | "updated"
    originalKept?: boolean
  },
  leave: { onBack: () => void; onMoved: () => void },
): void {
  const vault = vaultLabel(target)
  if (result.moved) {
    notify(t("popup.transfer.moved", { vault }), "success")
    leave.onMoved()
    return
  }
  if (result.originalKept) {
    notify(t("popup.transfer.originalKept", { vault }), "error")
    leave.onBack()
    return
  }
  notify(
    result.outcome === "updated"
      ? t("popup.transfer.updated", { vault })
      : t("popup.transfer.copied", { vault }),
    "success",
  )
  leave.onBack()
}

/**
 * The attempt to store the item where the user sends it. A retry to the same vault and folder looks
 * for a copy an earlier try stored without a reply; another destination is a new attempt.
 */
function attemptFor(
  transferId: string,
  target: VaultInfo,
  folderId: string | null,
): string {
  return `${transferId}:${target.id}:${folderId ?? ""}`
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
  const { busy, run } = useAction()
  const [transferId] = useState(() => crypto.randomUUID())
  const { data: targetGroups, reload } = useBackgroundQuery(
    "popup.groups",
    { vaultId: selected?.vault.id ?? "" },
    { enabled: choice.showsFolders },
  )

  const submit = () => {
    if (!selected) return
    void run(async () => {
      const result = await callBackground("popup.transferLogin", {
        sourceVaultId: vault.id,
        loginId: login.id,
        targetVaultId: selected.vault.id,
        conflict: choice.conflict,
        move: choice.move,
        folderId: choice.folderId,
        importTotp: choice.importTotp,
        attempt: attemptFor(transferId, selected.vault, choice.folderId),
      })
      if (result.totpSetupRequested) {
        notify(t("popup.transfer.codeSetupRequested"), "success")
        onBack()
      } else {
        finishTransfer(selected.vault, result, { onBack, onMoved })
      }
    })
  }

  return (
    <TransferFrame
      title={t("popup.transfer.title")}
      source={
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
      }
      submitLabel={
        selected
          ? submitActionLabel(selected, choice.conflict, choice.move)
          : t("popup.transfer.title")
      }
      canSubmit={selected !== null}
      busy={busy}
      onBack={onBack}
      onSubmit={submit}
    >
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
              vaultId={selected.vault.id}
              onCreated={reload}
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
    </TransferFrame>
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
  const { busy, run } = useAction()
  const [transferId] = useState(() => crypto.randomUUID())

  useEffect(() => {
    if (!selected) return
    setMove(false)
    setFolderId(null)
  }, [selected])

  const { data: targetGroups, reload } = useBackgroundQuery(
    "popup.groups",
    { vaultId: selected?.vault.id ?? "" },
    { enabled: selected !== null },
  )

  const submit = () => {
    if (!selected) return
    void run(async () => {
      const result = await callBackground("popup.transferNote", {
        sourceVaultId: vault.id,
        noteId: note.id,
        targetVaultId: selected.vault.id,
        move: move && selected.canMove,
        folderId,
        attempt: attemptFor(transferId, selected.vault, folderId),
      })
      finishTransfer(selected.vault, result, { onBack, onMoved })
    })
  }

  return (
    <TransferFrame
      title={t("popup.transfer.noteTitle")}
      source={
        <SourceCard
          vault={vault}
          icon={
            <NoteIcon kind={note.recordKind} className="size-9 rounded-lg" />
          }
        >
          <div className="min-w-0 flex-1 truncate text-sm font-medium">
            {note.name}
          </div>
        </SourceCard>
      }
      submitLabel={noteSubmitLabel(selected, move)}
      canSubmit={selected !== null}
      busy={busy}
      onBack={onBack}
      onSubmit={submit}
    >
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
              vaultId={selected.vault.id}
              onCreated={reload}
              folders={targetGroups.folders}
              value={folderId}
              onChange={setFolderId}
            />
          )}

          {selected.omitsAttachments && (
            <p className="text-sm text-muted-foreground">
              {t("popup.transfer.omittedNotice", {
                fields: t("popup.detail.attachments"),
              })}
            </p>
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
    </TransferFrame>
  )
}
