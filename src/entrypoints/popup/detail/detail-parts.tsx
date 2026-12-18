import {
  ArchiveRestoreIcon,
  CheckIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  StarIcon,
  Trash2Icon,
} from "lucide-react"
import { type ReactNode, type RefObject, useRef, useState } from "react"
import { callBackground } from "@/background/api"
import { BusyButton } from "@/components/keyward/busy-button"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { FormError } from "@/components/keyward/form-field"
import { notify, notifyError } from "@/components/keyward/notify"
import { SecretInput } from "@/components/keyward/secret-input"
import { Button } from "@/components/ui/button"
import { useAction } from "@/hooks/use-action"
import { useCopiedFeedback } from "@/hooks/use-copied-feedback"
import type { ErrorCode } from "@/lib/error-codes"
import { t } from "@/lib/i18n"
import type { CustomField } from "@/lib/providers/types"
import { cn } from "@/lib/utils"
import { useTrashActions } from "./trash-actions"

/** Shown in place of a secret that is not revealed; it does not tell the secret's length. */
export const SECRET_MASK = "••••••••••••"

export function MaskText() {
  return <span className="font-mono tracking-wider">{SECRET_MASK}</span>
}

function charClass(char: string): string | undefined {
  if (/[0-9]/.test(char)) return "text-secret-digit"
  if (/[a-zA-Z]/.test(char)) return undefined
  return "text-secret-symbol"
}

/** A revealed secret, with digits and symbols coloured apart from letters. */
export function SecretText({ value }: { value: string }) {
  return (
    <span className="font-mono select-all">
      {[...value].map((char, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: characters repeat; their position is their identity.
        <span key={index} className={charClass(char)}>
          {char}
        </span>
      ))}
    </span>
  )
}

/**
 * Copies text through the background, which clears a secret from the clipboard after a while; false
 * when the copy failed and a toast says why.
 */
export async function copyText(
  text: string,
  secret: boolean,
): Promise<boolean> {
  try {
    await callBackground("popup.copyText", { text, secret })
    return true
  } catch (error) {
    notifyError(error)
    return false
  }
}

export function Section({
  title,
  hideTitle = false,
  children,
}: {
  title?: string
  hideTitle?: boolean
  children: ReactNode
}) {
  return (
    <section className="border-t pt-3 first:border-t-0 first:pt-0">
      {title && (
        <h2
          className={
            hideTitle ? "sr-only" : "text-xs font-medium text-muted-foreground"
          }
        >
          {title}
        </h2>
      )}
      {children}
    </section>
  )
}

/** A detail row: an optional label over the value, and the value's buttons on the right. */
export function DetailRow({
  label,
  children,
  actions,
  valueRef,
}: {
  label?: string
  children: ReactNode
  actions?: ReactNode
  valueRef?: RefObject<HTMLDivElement | null>
}) {
  return (
    <div className="flex min-h-12 items-center gap-1.5 py-2">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {label && (
          <span className="text-xs text-muted-foreground">{label}</span>
        )}
        <div ref={valueRef} className="text-sm [overflow-wrap:anywhere]">
          {children}
        </div>
      </div>
      {actions && <div className="flex shrink-0 gap-0.5">{actions}</div>}
    </div>
  )
}

export function IconButton({
  label,
  onClick,
  disabled,
  busy = false,
  children,
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  /** Shows a spinner in place of the icon and keeps the focus while the button's request runs. */
  busy?: boolean
  children: ReactNode
}) {
  return (
    <BusyButton
      variant="ghost"
      size="icon-sm"
      className="text-muted-foreground hover:text-foreground"
      aria-label={label}
      title={label}
      busy={busy}
      disabled={disabled}
      icon={children}
      onClick={onClick}
    />
  )
}

/**
 * The star in a detail view's header. It turns at once, and turns back when the vault refuses the
 * change, whose toast says why.
 */
export function FavoriteButton({
  vaultId,
  itemId,
  favorite,
  onChange,
}: {
  vaultId: string
  itemId: string
  favorite: boolean
  onChange: (favorite: boolean) => void
}) {
  const { busy, run } = useAction()
  const label = favorite
    ? t("popup.detail.unfavorite")
    : t("popup.detail.favorite")
  const toggle = () =>
    run(async () => {
      onChange(!favorite)
      try {
        await callBackground("popup.setFavorite", {
          vaultId,
          itemId,
          favorite: !favorite,
        })
      } catch (error) {
        onChange(favorite)
        throw error
      }
    })
  // The star turns at once, so it shows no spinner; it keeps the focus while the vault answers, as
  // BusyButton does.
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className={cn(
        "data-disabled:pointer-events-none data-disabled:opacity-50",
        favorite
          ? "text-brand-ink hover:text-brand-ink"
          : "text-muted-foreground hover:text-foreground",
      )}
      aria-label={label}
      title={label}
      aria-pressed={favorite}
      aria-busy={busy || undefined}
      disabled={busy}
      focusableWhenDisabled={busy}
      onClick={() => void toggle()}
    >
      <StarIcon className={cn(favorite && "fill-current")} />
    </Button>
  )
}

const WRONG_PASSWORD: readonly ErrorCode[] = ["bitwarden.wrongPassword"]

/**
 * Asks for the master password of an item that wants it again, and opens the item for a few
 * minutes once it is right.
 */
export function RepromptForm({
  vaultId,
  itemId,
  hint,
  onPassed,
}: {
  vaultId: string
  itemId: string
  hint: string
  onPassed: () => void
}) {
  const [password, setPassword] = useState("")
  const passwordRef = useRef<HTMLInputElement>(null)
  const { busy, fieldMessage, run } = useAction(WRONG_PASSWORD)
  const submit = async () => {
    const passed = await run(() =>
      callBackground("popup.passReprompt", { vaultId, itemId, password }),
    )
    if (!passed) {
      passwordRef.current?.focus()
      passwordRef.current?.select()
      return
    }
    setPassword("")
    onPassed()
  }
  return (
    <form
      className="flex flex-col gap-2 py-3"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <p className="text-xs text-muted-foreground">{hint}</p>
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <SecretInput
            ref={passwordRef}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={t("popup.reprompt.password")}
            aria-label={t("popup.reprompt.password")}
            autoComplete="current-password"
            autoFocus
          />
        </div>
        <BusyButton type="submit" busy={busy} disabled={!password}>
          {t("popup.reprompt.submit")}
        </BusyButton>
      </div>
      <FormError>{fieldMessage}</FormError>
    </form>
  )
}

export function RevealButton({
  shown,
  showLabel,
  hideLabel,
  disabled,
  onClick,
}: {
  shown: boolean
  showLabel: string
  hideLabel: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <IconButton
      label={shown ? hideLabel : showLabel}
      disabled={disabled}
      onClick={onClick}
    >
      {shown ? <EyeOffIcon /> : <EyeIcon />}
    </IconButton>
  )
}

/**
 * A copy button that shows a check for a moment once the copy went through. Its label stays, as
 * the copy is announced on its own and a changed label would be read out a second time.
 */
export function CopyButton({
  label,
  copy,
  disabled,
}: {
  label: string
  copy: () => Promise<boolean>
  disabled?: boolean
}) {
  const [done, showDone] = useCopiedFeedback<true>()
  return (
    <IconButton
      label={label}
      disabled={disabled}
      onClick={() =>
        void copy().then((copied) => {
          if (copied) showDone(true)
        })
      }
    >
      {done ? <CheckIcon /> : <CopyIcon />}
    </IconButton>
  )
}

/** Toggles one index in a set of shown entries, such as revealed fields of a list. */
export function toggled(
  shown: ReadonlySet<number>,
  index: number,
): ReadonlySet<number> {
  const next = new Set(shown)
  if (next.has(index)) next.delete(index)
  else next.add(index)
  return next
}

export function CustomFieldRow({
  field,
  shown,
  onToggle,
}: {
  field: CustomField
  shown: boolean
  onToggle: () => void
}) {
  switch (field.kind) {
    case "text":
      return (
        <DetailRow
          label={field.name}
          actions={
            field.value && (
              <CopyButton
                label={t("popup.detail.copyField")}
                copy={() => copyText(field.value, false)}
              />
            )
          }
        >
          <span className="whitespace-pre-wrap">{field.value}</span>
        </DetailRow>
      )
    case "hidden":
      return (
        <DetailRow
          label={field.name}
          actions={
            field.value && (
              <>
                <RevealButton
                  shown={shown}
                  showLabel={t("popup.detail.showField")}
                  hideLabel={t("popup.detail.hideField")}
                  onClick={onToggle}
                />
                <CopyButton
                  label={t("popup.detail.copyField")}
                  copy={() => copyText(field.value, true)}
                />
              </>
            )
          }
        >
          {shown ? <SecretText value={field.value} /> : <MaskText />}
        </DetailRow>
      )
    case "checkbox":
      return (
        <DetailRow label={field.name}>
          {field.checked
            ? t("popup.detail.checked")
            : t("popup.detail.unchecked")}
        </DetailRow>
      )
    case "linked": {
      const target =
        field.linkedTo === "username"
          ? t("popup.detail.username")
          : t("popup.detail.password")
      return (
        <DetailRow label={field.name}>
          <span className="text-muted-foreground">
            {t("popup.detail.linkedTo", { field: target })}
          </span>
        </DetailRow>
      )
    }
  }
}

/** Item metadata with a name on the left, its value on the right. */
export function InfoRow({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div className="flex min-h-10 items-center gap-3 py-2 text-sm">
      <span className="shrink-0">{label}</span>
      <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5 text-muted-foreground">
        {children}
      </span>
    </div>
  )
}

/**
 * The delete button of a detail view, which moves the item to the trash once the user confirms it
 * in a dialog. After a failed delete the button can be used again.
 */
export function DeleteButton({
  name,
  onDelete,
}: {
  /** The item's name, which the dialog asks about. */
  name: string
  /** False when the delete failed and its toast shows. */
  onDelete: () => Promise<boolean>
}) {
  const { busy, run } = useAction()
  const [asking, setAsking] = useState(false)
  return (
    <>
      <BusyButton
        variant="ghost"
        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
        busy={busy}
        icon={<Trash2Icon />}
        onClick={() => setAsking(true)}
      >
        {t("popup.detail.delete")}
      </BusyButton>
      <ConfirmDialog
        open={asking}
        title={t("popup.detail.deleteTitle", { name })}
        description={t("popup.detail.deleteDescription")}
        confirmLabel={t("popup.detail.moveToTrash")}
        onClose={() => setAsking(false)}
        onConfirm={() => void run(onDelete)}
      />
    </>
  )
}

/** Restore, and permanent delete after a confirming dialog, at the bottom of a trashed item's detail view. */
export function TrashActions({
  vaultId,
  itemId,
  name,
  editable,
  onDone,
}: {
  vaultId: string
  itemId: string
  name: string
  editable: boolean
  onDone: () => void
}) {
  const { running, restore, purge } = useTrashActions({
    vaultId,
    itemId,
    name,
    onDone,
  })
  const [askingToPurge, setAskingToPurge] = useState(false)

  if (!editable) {
    return (
      <p className="px-1 text-xs text-muted-foreground">
        {t("popup.trash.readOnly")}
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <BusyButton
        variant="outline"
        busy={running === "restore"}
        disabled={running !== null}
        icon={<ArchiveRestoreIcon />}
        onClick={() => void restore()}
      >
        {t("popup.trash.restore")}
      </BusyButton>
      <BusyButton
        variant="outline"
        busy={running === "purge"}
        disabled={running !== null}
        icon={<Trash2Icon />}
        onClick={() => setAskingToPurge(true)}
      >
        {t("popup.trash.purge")}
      </BusyButton>
      <ConfirmDialog
        open={askingToPurge}
        title={t("popup.trash.purgeTitle", { name })}
        description={t("popup.cannotUndo")}
        confirmLabel={t("popup.trash.purge")}
        onClose={() => setAskingToPurge(false)}
        onConfirm={() => void purge()}
      />
    </div>
  )
}

/** Restore from archive at the bottom of an archived item's detail view. */
export function ArchiveActions({
  vaultId,
  itemId,
  name,
  editable,
  onDone,
}: {
  vaultId: string
  itemId: string
  name: string
  editable: boolean
  onDone: () => void
}) {
  const { busy, run } = useAction()

  if (!editable) {
    return (
      <p className="px-1 text-xs text-muted-foreground">
        {t("popup.trash.readOnly")}
      </p>
    )
  }

  const unarchive = () =>
    run(async () => {
      await callBackground("popup.unarchiveItem", { vaultId, itemId })
      notify(t("popup.archive.unarchived", { name }), "success")
      onDone()
    })

  return (
    <div className="flex flex-col gap-1.5">
      <BusyButton
        variant="outline"
        busy={busy}
        icon={<ArchiveRestoreIcon />}
        onClick={() => void unarchive()}
      >
        {t("popup.archive.unarchive")}
      </BusyButton>
      <p className="px-1 text-xs text-muted-foreground">
        {t("popup.archive.hint")}
      </p>
    </div>
  )
}
