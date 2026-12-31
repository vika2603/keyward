import { ArrowRightLeftIcon, InfoIcon } from "lucide-react"
import { type ReactNode, useId, useState } from "react"
import {
  callBackground,
  type TransferLoginResult,
  type TransferTarget,
} from "@/background/api"
import type { TransferOptions, TransferResult } from "@/background/transfer"
import { BrandIcon, vaultLabel } from "@/components/keyward/brand-icon"
import { ActionForm, FormField } from "@/components/keyward/form-field"
import { NoteIcon } from "@/components/keyward/note-icon"
import { notify, notifyError } from "@/components/keyward/notify"
import { SiteIcon } from "@/components/keyward/site-icon"
import { VaultSelect } from "@/components/keyward/vault-select"
import { BusyButton, Button } from "@/components/ui/button"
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
function SwitchCard(props: {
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
          {props.label}
        </div>
        <div id={`${id}-hint`} className="text-xs text-muted-foreground">
          {props.hint}
        </div>
      </div>
      <Switch
        id={id}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint`}
        checked={props.checked}
        disabled={props.disabled}
        onCheckedChange={props.onCheckedChange}
      />
    </label>
  )
}

/** The item being transferred, beside the vault it is in. */
function SourceCard(props: {
  vault: VaultInfo
  icon: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border/80 bg-card px-3 py-2.5 shadow-2xs">
      {props.icon}
      {props.children}
      <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        <BrandIcon kind={props.vault.kind} className="size-3.5" />
        <span className="max-w-24 truncate">{vaultLabel(props.vault)}</span>
      </div>
    </div>
  )
}

/** The target's login for the same site and user name, and what the transfer does with it. */
function ExistingLoginCard(props: {
  target: TransferTarget
  conflict: TransferConflict
  disabled: boolean
  onConflictChange: (conflict: TransferConflict) => void
}) {
  const { onConflictChange } = props
  const choice = existingChoiceOf(props.target)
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
          value={props.conflict}
          onValueChange={(value) => {
            if (value === "update" || value === "create")
              onConflictChange(value)
          }}
        >
          <TabsList className="w-full">
            <TabsTrigger value="update" disabled={props.disabled}>
              {t("popup.transfer.existingUpdate")}
            </TabsTrigger>
            <TabsTrigger value="create" disabled={props.disabled}>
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

/** Login conflicts stay between the vault picker and the optional destination folder. */
function Destination(props: {
  choice: ReturnType<typeof useChosenTarget>
  showsFolders?: boolean
  children?: ReactNode
}) {
  const { showsFolders = true } = props
  const { selected, targets, select, folderId, setFolderId } = props.choice
  const { data, reload } = useBackgroundQuery(
    "popup.groups",
    { vaultId: selected?.vault.id ?? "" },
    { enabled: !!selected && showsFolders },
  )
  if (!selected) return null
  const label = t("popup.transfer.destination")
  return (
    <>
      <FormField label={label}>
        <VaultSelect
          vaults={targets.map(({ vault }) => vault)}
          value={selected.vault.id}
          onChange={select}
          label={label}
        />
      </FormField>
      {props.children}
      {data && (
        <FolderSelectField
          vaultId={selected.vault.id}
          onCreated={reload}
          folders={data.folders}
          value={folderId}
          onChange={setFolderId}
        />
      )}
    </>
  )
}

/**
 * A transfer view: the header, the item beside its vault, the form's own fields, and the footer
 * whose button submits the form.
 */
function TransferFrame(props: {
  title: string
  source: ReactNode
  submitLabel?: string
  canSubmit: boolean
  loading: boolean
  empty: string
  busy: boolean
  onBack: () => void
  onSubmit: () => void
  children: ReactNode
}) {
  const { onSubmit } = props
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BackHeader focusTitle title={props.title} onBack={props.onBack} />
      <ActionForm className="flex min-h-0 flex-1 flex-col" onSubmit={onSubmit}>
        <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto bg-canvas px-4 py-3">
          {props.source}
          {props.loading && <Skeleton className="h-24 w-full rounded-xl" />}
          {!props.loading && !props.canSubmit && (
            <p className="rounded-xl border border-border/80 bg-card px-3 py-4 text-center text-sm text-muted-foreground">
              {props.empty}
            </p>
          )}
          {props.children}
        </div>
        <div className="flex items-center justify-end gap-2 border-t bg-background px-4 py-3">
          <Button type="button" variant="outline" onClick={props.onBack}>
            {t("popup.edit.cancel")}
          </Button>
          <BusyButton
            type="submit"
            busy={props.busy}
            disabled={!props.canSubmit}
            icon={<ArrowRightLeftIcon />}
            className="min-w-0 shrink"
          >
            <span className="truncate">{props.submitLabel ?? props.title}</span>
          </BusyButton>
        </div>
      </ActionForm>
    </div>
  )
}

interface TransferProps {
  vault: VaultInfo
  onBack: () => void
  onMoved: () => void
}

/** Both item kinds share the retry key, single submission and navigation after a copy or move. */
function useTransfer(
  { vault, onBack, onMoved }: TransferProps,
  { selected, move, folderId }: ReturnType<typeof useChosenTarget>,
  send: (
    options: TransferOptions,
  ) => Promise<TransferResult | TransferLoginResult>,
  conflict: TransferConflict = "create",
) {
  const { busy, run } = useAction()
  const [id] = useState(() => crypto.randomUUID())
  const submit = () => {
    if (!selected) return
    void run(async () => {
      const target = selected.vault
      const result = await send({
        sourceVaultId: vault.id,
        targetVaultId: target.id,
        move,
        folderId,
        // Retrying in the same vault and folder must not store a second copy.
        attempt: `${id}:${target.id}:${folderId ?? ""}`,
      })
      const label = { vault: vaultLabel(target) }
      const outcome = "outcome" in result ? result.outcome : undefined
      if (outcome === "unconfirmed") notify(t("error.apple.saveUnconfirmed"))
      else if ("totpSetupRequested" in result && result.totpSetupRequested)
        notify(t("popup.transfer.codeSetupRequested"), "success")
      else if (result.moved) {
        notify(t("popup.transfer.moved", label), "success")
        onMoved()
        return
      } else if (result.originalKept)
        notify(t("popup.transfer.originalKept", label), "error")
      else
        notify(
          t(
            outcome === "updated"
              ? "popup.transfer.updated"
              : "popup.transfer.copied",
            label,
          ),
          "success",
        )
      onBack()
    })
  }
  return {
    busy,
    canSubmit: selected !== null,
    onSubmit: submit,
    onBack,
    submitLabel: selected
      ? submitActionLabel(selected, conflict, move)
      : undefined,
  }
}

/** Transfers a login from one ready vault to another. */
export function TransferView(props: TransferProps & { login: LoginSummary }) {
  const { login } = props
  const choice = useTransferTarget(props.vault.id, login.id)
  const { selected } = choice
  const form = useTransfer(
    props,
    choice,
    (options) =>
      callBackground("popup.transferLogin", {
        ...options,
        loginId: login.id,
        conflict: choice.conflict,
        importTotp: choice.importTotp,
      }),
    choice.conflict,
  )

  return (
    <TransferFrame
      {...form}
      title={t("popup.transfer.title")}
      loading={choice.loading}
      empty={t("popup.transfer.noTargets")}
      source={
        <SourceCard
          vault={props.vault}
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
    >
      {selected && (
        <>
          <Destination choice={choice} showsFolders={choice.showsFolders}>
            <ExistingLoginCard
              target={selected}
              conflict={choice.chosenConflict}
              disabled={form.busy}
              onConflictChange={choice.setConflict}
            />
          </Destination>

          {selected.canImportTotp && (
            <SwitchCard
              label={t("popup.transfer.importTotpLabel")}
              hint={t("popup.transfer.importTotpHint")}
              checked={choice.importTotp}
              disabled={form.busy}
              onCheckedChange={choice.setImportTotp}
            />
          )}

          {choice.canMove && (
            <SwitchCard
              label={t("popup.transfer.moveLabel")}
              hint={t("popup.transfer.moveHint")}
              checked={choice.move}
              disabled={form.busy}
              onCheckedChange={choice.setMove}
            />
          )}

          <TransferNotices
            notices={transferNotices(props.vault, selected, choice.importTotp)}
          />
        </>
      )}
    </TransferFrame>
  )
}

/** Transfers a secure note from one ready Bitwarden vault to another. */
export function TransferNoteView(props: TransferProps & { note: NoteSummary }) {
  const { note } = props
  const { data, error } = useBackgroundQuery(
    "popup.transferNoteTargets",
    { vaultId: props.vault.id, noteId: note.id },
    { onError: notifyError },
  )
  const choice = useChosenTarget(data?.targets ?? [])
  const { selected, move, setMove } = choice
  const form = useTransfer(
    props,
    { ...choice, move: move && !!selected?.canMove },
    (options) =>
      callBackground("popup.transferNote", { ...options, noteId: note.id }),
  )

  return (
    <TransferFrame
      {...form}
      title={t("popup.transfer.noteTitle")}
      loading={data === null && error === null}
      empty={t("popup.transfer.noNoteTargets")}
      source={
        <SourceCard
          vault={props.vault}
          icon={
            <NoteIcon kind={note.recordKind} className="size-9 rounded-lg" />
          }
        >
          <div className="min-w-0 flex-1 truncate text-sm font-medium">
            {note.name}
          </div>
        </SourceCard>
      }
    >
      {selected && (
        <>
          <Destination choice={choice} />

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
              disabled={form.busy}
              onCheckedChange={setMove}
            />
          )}
        </>
      )}
    </TransferFrame>
  )
}
