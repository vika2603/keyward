import * as Icons from "lucide-react"
import { type ReactNode, type RefObject, useRef, useState } from "react"
import { callBackground } from "@/background/api"
import { ActionForm, FormError } from "@/components/keyward/form-field"
import { notifyError } from "@/components/keyward/notify"
import { SecretInput } from "@/components/keyward/secret-input"
import { BusyButton, ToolButton } from "@/components/ui/button"
import { useAction } from "@/hooks/use-action"
import { useCopiedFeedback } from "@/hooks/use-copied-feedback"
import type { ErrorCode } from "@/lib/error-codes"
import { t } from "@/lib/i18n"
import type { CustomField } from "@/lib/providers/types"
import { cn } from "@/lib/utils"

export { ArchiveActions, TrashActions } from "../recovery-actions"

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

export function Section(props: {
  title?: string
  hideTitle?: boolean
  children: ReactNode
}) {
  const { hideTitle = false } = props
  return (
    <section className="border-t pt-3 first:border-t-0 first:pt-0">
      {props.title && (
        <h2
          className={
            hideTitle ? "sr-only" : "text-xs font-medium text-muted-foreground"
          }
        >
          {props.title}
        </h2>
      )}
      {props.children}
    </section>
  )
}

/** A detail row: an optional label over the value, and the value's buttons on the right. */
export function DetailRow(props: {
  label?: string
  children: ReactNode
  actions?: ReactNode
  valueRef?: RefObject<HTMLDivElement | null>
}) {
  return (
    <div className="flex min-h-12 items-center gap-1.5 py-2">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {props.label && (
          <span className="text-xs text-muted-foreground">{props.label}</span>
        )}
        <div ref={props.valueRef} className="text-sm [overflow-wrap:anywhere]">
          {props.children}
        </div>
      </div>
      {props.actions && (
        <div className="flex shrink-0 gap-0.5">{props.actions}</div>
      )}
    </div>
  )
}

export function IconButton(props: {
  label: string
  onClick: () => void
  disabled?: boolean
  /** Shows a spinner in place of the icon and keeps the focus while the button's request runs. */
  busy?: boolean
  children: ReactNode
}) {
  const { busy = false } = props
  return (
    <BusyButton
      variant="ghost"
      size="icon-sm"
      className="text-muted-foreground hover:text-foreground"
      actionLabel={props.label}
      busy={busy}
      disabled={props.disabled}
      icon={props.children}
      onClick={props.onClick}
    />
  )
}

/**
 * The star in a detail view's header. It turns at once, and turns back when the vault refuses the
 * change, whose toast says why.
 */
export function FavoriteButton(props: {
  vaultId: string
  itemId: string
  favorite: boolean
  onChange: (favorite: boolean) => void
}) {
  const { favorite } = props
  const { busy, run } = useAction()
  const label = favorite
    ? t("popup.detail.unfavorite")
    : t("popup.detail.favorite")
  const toggle = () =>
    run(async () => {
      props.onChange(!favorite)
      try {
        await callBackground("popup.setFavorite", {
          vaultId: props.vaultId,
          itemId: props.itemId,
          favorite: !favorite,
        })
      } catch (error) {
        props.onChange(favorite)
        throw error
      }
    })
  // The star turns at once, so it shows no spinner; it keeps the focus while the vault answers, as
  // BusyButton does.
  return (
    <ToolButton
      className={cn(
        "data-disabled:pointer-events-none data-disabled:opacity-50",
        favorite
          ? "text-brand-ink hover:text-brand-ink"
          : "text-muted-foreground hover:text-foreground",
      )}
      actionLabel={label}
      aria-pressed={favorite}
      aria-busy={busy || undefined}
      disabled={busy}
      focusableWhenDisabled={busy}
      onClick={() => void toggle()}
    >
      <Icons.Star
        className={cn(
          "motion-safe:transition-[scale,fill] motion-safe:duration-150",
          favorite && "scale-110 fill-current",
        )}
      />
    </ToolButton>
  )
}

const WRONG_PASSWORD: readonly ErrorCode[] = ["bitwarden.wrongPassword"]

/**
 * Asks for the master password of an item that wants it again, and opens the item for a few
 * minutes once it is right.
 */
export function RepromptForm(props: {
  vaultId: string
  itemId: string
  hint: string
  onPassed: () => void
}) {
  const { onPassed } = props
  const [password, setPassword] = useState("")
  const passwordRef = useRef<HTMLInputElement>(null)
  const { busy, fieldMessage, run } = useAction(WRONG_PASSWORD)
  const submit = async () => {
    const passed = await run(() =>
      callBackground("popup.passReprompt", {
        vaultId: props.vaultId,
        itemId: props.itemId,
        password,
      }),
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
    <ActionForm className="flex flex-col gap-2 py-3" onSubmit={submit}>
      <p className="text-xs text-muted-foreground">{props.hint}</p>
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
    </ActionForm>
  )
}

export function RevealButton(props: {
  shown: boolean
  showLabel: string
  hideLabel: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <IconButton
      label={props.shown ? props.hideLabel : props.showLabel}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.shown ? <Icons.EyeOff /> : <Icons.Eye />}
    </IconButton>
  )
}

/**
 * A copy button that shows a check for a moment once the copy went through. Its label stays, as
 * the copy is announced on its own and a changed label would be read out a second time.
 */
export function CopyButton(props: {
  label: string
  copy: () => Promise<boolean>
  disabled?: boolean
}) {
  const [done, showDone] = useCopiedFeedback<true>()
  return (
    <IconButton
      label={props.label}
      disabled={props.disabled}
      onClick={() =>
        void props.copy().then((copied) => {
          if (copied) showDone(true)
        })
      }
    >
      {done ? <Icons.Check /> : <Icons.Copy />}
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

export function CustomFieldRow(props: {
  field: CustomField
  shown: boolean
  onToggle: () => void
}) {
  const { field } = props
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
                  shown={props.shown}
                  showLabel={t("popup.detail.showField")}
                  hideLabel={t("popup.detail.hideField")}
                  onClick={props.onToggle}
                />
                <CopyButton
                  label={t("popup.detail.copyField")}
                  copy={() => copyText(field.value, true)}
                />
              </>
            )
          }
        >
          {props.shown ? <SecretText value={field.value} /> : <MaskText />}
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
export function InfoRow(props: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 items-start gap-4 py-2 text-sm">
      <span className="shrink-0 text-muted-foreground">{props.label}</span>
      <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5 text-right [overflow-wrap:anywhere]">
        {props.children}
      </span>
    </div>
  )
}
