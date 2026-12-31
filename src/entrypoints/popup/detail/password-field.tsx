import { ShieldAlertIcon } from "lucide-react"
import { useCallback, useRef, useState } from "react"
import { callBackground } from "@/background/api"
import { useCopyThrough } from "@/components/keyward/copy-through"
import { notify, requestOrNotify } from "@/components/keyward/notify"
import { useReplaceableRequest } from "@/components/keyward/replaceable-request"
import { useAction } from "@/hooks/use-action"
import { t } from "@/lib/i18n"
import {
  CopyButton,
  copyText,
  DetailRow,
  IconButton,
  MaskText,
  RevealButton,
  SecretText,
} from "./detail-parts"

/**
 * A login's password, masked until it is shown. It is read from the vault only when shown, copied
 * or checked, and once; a vault the system confirms for asks for Touch ID first, which the field
 * says meanwhile. Its buttons stay active then: a prompt the user dismissed leaves the read
 * waiting, and a button asks again.
 */
export function PasswordField(props: {
  ids: { vaultId: string; loginId: string }
  confirmsWithSystem: boolean
  /** Tells whether the password waits for Touch ID or the provider. */
  onPendingChange: (pending: boolean) => void
}) {
  const [password, setPassword] = useState<string | null>(null)
  const [revealed, setRevealed] = useState(false)
  const [pending, setPending] = useState(false)
  const { busy: checkingBreach, run: runBreachCheck } = useAction()
  const valueRef = useRef<HTMLDivElement>(null)
  const reads = useReplaceableRequest()

  const readPassword = useCallback(async (): Promise<string | null> => {
    if (password !== null) return password || null
    const read = reads.begin()
    if (read === null) return null
    setPending(true)
    props.onPendingChange(true)
    const result = await requestOrNotify(() =>
      callBackground("popup.revealPassword", props.ids),
    )
    if (!reads.end(read)) return null
    setPending(false)
    props.onPendingChange(false)
    if (result) setPassword(result.password)
    return result?.password || null
  }, [password, props.ids, props.onPendingChange, reads])

  const checkBreach = async () => {
    // The password read for showing or copying is checked as it is, without asking the vault again.
    // The read stays outside the action: a dismissed Touch ID prompt leaves it waiting, and the
    // button asks again.
    const known = await readPassword()
    if (known === null) return
    await runBreachCheck(async () => {
      const { count } = await callBackground("popup.checkBreach", {
        ...props.ids,
        password: known,
      })
      notify(
        count > 0
          ? t("popup.security.breachFound", { count })
          : t("popup.security.breachClear"),
      )
    })
  }

  const copyPassword = useCallback(async () => {
    const value = await readPassword()
    return value !== null && copyText(value, true)
  }, [readPassword])

  const toggle = async () => {
    if (revealed) {
      setRevealed(false)
      return
    }
    const value = await readPassword()
    if (value !== null) setRevealed(true)
  }

  useCopyThrough(
    valueRef,
    useCallback(() => void copyPassword(), [copyPassword]),
  )

  // A successful read can confirm the login has no password. A failed read
  // leaves the controls available for a retry and reports its actual error.
  if (password === "")
    return (
      <DetailRow label={t("popup.detail.password")}>
        <span role="status" className="text-muted-foreground">
          {t("popup.detail.passwordNotSaved")}
        </span>
      </DetailRow>
    )

  const waits = pending && !props.confirmsWithSystem

  return (
    <DetailRow
      label={t("popup.detail.password")}
      valueRef={valueRef}
      actions={
        <>
          <IconButton
            label={t("popup.security.checkBreach")}
            busy={checkingBreach}
            disabled={waits}
            onClick={() => void checkBreach()}
          >
            <ShieldAlertIcon />
          </IconButton>
          <RevealButton
            shown={revealed}
            showLabel={t("popup.detail.showPassword")}
            hideLabel={t("popup.detail.hidePassword")}
            disabled={waits}
            onClick={() => void toggle()}
          />
          <CopyButton
            label={t("popup.copyPassword")}
            disabled={waits}
            copy={copyPassword}
          />
        </>
      }
    >
      <PasswordValue
        password={revealed ? password : null}
        awaitingTouchId={pending && props.confirmsWithSystem}
      />
    </DetailRow>
  )
}

/** The password while it is shown, a mask otherwise, or the Touch ID request it waits for. */
function PasswordValue(props: {
  password: string | null
  awaitingTouchId: boolean
}) {
  if (props.awaitingTouchId)
    return (
      <span className="text-xs text-muted-foreground">
        {t("popup.main.confirmTouchId")}
      </span>
    )
  return props.password === null ? (
    <MaskText />
  ) : (
    <SecretText value={props.password} />
  )
}
