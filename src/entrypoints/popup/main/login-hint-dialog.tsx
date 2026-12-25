import { useEffect, useState } from "react"
import { callBackground } from "@/background/api"
import { notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useAction } from "@/hooks/use-action"
import { t } from "@/lib/i18n"
import {
  isLoginMethod,
  type LoginMethod,
  loginMethods,
  type MethodHint,
} from "@/lib/login-method"

function name(method: LoginMethod) {
  if (method === "password") return t("popup.method.password")
  if (method === "passkey") return t("popup.method.passkey")
  if (method === "WeChat") return t("popup.method.wechat")
  return method
}

export function LoginHintDialog({
  origin,
  close,
}: {
  origin: string
  close: () => void
}) {
  const [hint, setHint] = useState<MethodHint | null>()
  const [choice, setChoice] = useState<LoginMethod | "clear" | "off">("clear")
  const { busy, run } = useAction()
  useEffect(() => {
    let active = true
    void callBackground("popup.loginHint", { origin }).then(
      (value) => {
        if (!active) return
        setHint(value)
        if (value === "off") setChoice("off")
        else setChoice(value?.pinned ? value.method : "clear")
      },
      (error) => {
        if (active) {
          notifyError(error)
          close()
        }
      },
    )
    return () => {
      active = false
    }
  }, [origin, close])
  const save = (next: typeof choice) =>
    void run(async () => {
      await callBackground("popup.loginHint", { origin, choice: next })
      close()
    })
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent className="max-w-[330px] gap-3 p-4">
        <DialogHeader>
          <DialogTitle className="text-sm">
            {t("popup.method.title")}
          </DialogTitle>
        </DialogHeader>
        <div className="truncate text-xs text-muted-foreground" title={origin}>
          {origin}
        </div>
        {hint && hint !== "off" && (
          <p className="text-sm">
            {t(hint.pinned ? "popup.method.pinned" : "popup.method.recent", {
              method: name(hint.method),
            })}
          </p>
        )}
        <select
          aria-label={t("popup.method.title")}
          className="h-9 w-full rounded-md border bg-background px-2 text-sm"
          disabled={busy || hint === undefined}
          value={choice}
          onChange={(event) => {
            const value = event.target.value
            if (isLoginMethod(value) || value === "clear" || value === "off")
              setChoice(value)
          }}
        >
          <option value="clear">{t("popup.method.auto")}</option>
          {loginMethods.map((method) => (
            <option key={method} value={method}>
              {name(method)}
            </option>
          ))}
          <option value="off">{t("popup.method.off")}</option>
        </select>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t("popup.method.description")}
        </p>
        <div className="flex justify-end gap-2">
          {hint && hint !== "off" && (
            <Button
              size="sm"
              variant="ghost"
              className="mr-auto"
              disabled={busy}
              onClick={() => save("clear")}
            >
              {t("popup.method.clear")}
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={close}>
            {t("popup.cancel")}
          </Button>
          <Button
            size="sm"
            disabled={busy || hint === undefined}
            onClick={() =>
              choice === "clear" && hint && hint !== "off" && !hint.pinned
                ? close()
                : save(choice)
            }
          >
            {t("popup.method.save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
