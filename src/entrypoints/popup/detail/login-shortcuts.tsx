import { ChevronDownIcon, ExternalLinkIcon, KeyRoundIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { callBackground } from "@/background/api"
import { InlineButton } from "@/components/keyward/inline-button"
import { notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { t } from "@/lib/i18n"
import {
  colors,
  type LoginTools,
  loginTools,
  passkeySetup,
  saveTools,
  shortcutUrl,
  toolKey,
} from "@/lib/login-tools"
import { changePasswordUrlFor } from "@/lib/security-check"
import { cn } from "@/lib/utils"
import { closeIfPopup } from "../pop-out"

const empty: LoginTools = { nickname: "", color: "", links: [] }

export function LoginShortcuts({
  vaultId,
  loginId,
  host,
  passkey,
}: {
  vaultId: string
  loginId: string
  host?: string
  passkey: boolean
}) {
  const [saved, setSaved] = useState(empty)
  const [draft, edit] = useState<LoginTools | null>(null)
  const [key, setKey] = useState("")
  useEffect(() => {
    let active = true
    void Promise.all([toolKey(vaultId, loginId), loginTools.getValue()]).then(
      ([id, all]) => {
        if (active) {
          setSaved(all[id] ?? empty)
          setKey(id)
        }
      },
      notifyError,
    )
    return () => {
      active = false
    }
  }, [vaultId, loginId])
  const setup = passkey ? null : passkeySetup(host)
  const links = draft?.links.map((link) => link.trim()).filter(Boolean) ?? []
  const invalid = links.some((link) => !shortcutUrl(link))
  const save = async () => {
    if (!draft || invalid || !key) return
    const next = {
      ...draft,
      nickname: draft.nickname.trim(),
      links: [...new Set(links)],
    }
    await saveTools(key, next)
    setSaved(next)
    edit(null)
  }
  const open = (url: string) =>
    void browser.tabs.create({ url }).then(() => closeIfPopup(), notifyError)
  return (
    <section className="border-t pt-2">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <InlineButton
          className="max-w-full"
          aria-expanded={!!draft}
          onClick={() => edit(draft ? null : saved)}
        >
          {saved.color && (
            <span
              className="mr-0.5 size-2 rounded-full"
              style={{ backgroundColor: saved.color }}
            />
          )}
          <span className="truncate">
            {saved.nickname || t("assist.tools")}
          </span>
          <ChevronDownIcon
            className={cn("transition-transform", draft && "rotate-180")}
          />
        </InlineButton>
        {host && changePasswordUrlFor(host) && (
          <InlineButton
            onClick={() =>
              void callBackground("popup.changePassword", {
                vaultId,
                loginId,
                host,
              }).then(() => closeIfPopup(), notifyError)
            }
          >
            <KeyRoundIcon />
            {t("assist.change")}
          </InlineButton>
        )}
        {setup && (
          <InlineButton onClick={() => open(setup)}>
            <ExternalLinkIcon />
            {t("assist.passkey")}
          </InlineButton>
        )}
      </div>
      {!draft &&
        saved.links.map((link) => {
          const url = shortcutUrl(link)
          return (
            url && (
              <InlineButton
                key={link}
                className="max-w-full"
                title={url}
                onClick={() => open(url)}
              >
                <ExternalLinkIcon />
                <span className="truncate">{url}</span>
              </InlineButton>
            )
          )
        })}
      {draft && (
        <div className="flex flex-col gap-2 py-2">
          <Input
            value={draft.nickname}
            maxLength={32}
            aria-label={t("assist.nickname")}
            placeholder={t("assist.nickname")}
            onChange={(event) =>
              edit({ ...draft, nickname: event.target.value })
            }
          />
          <div className="flex gap-2">
            {colors.map((color, index) => (
              <button
                type="button"
                aria-label={t("assist.color", { number: index + 1 })}
                aria-pressed={color === draft.color}
                key={color}
                style={{ backgroundColor: color }}
                className="m-1 size-5 rounded-full aria-pressed:ring-2 aria-pressed:ring-foreground aria-pressed:ring-offset-2"
                onClick={() =>
                  edit({ ...draft, color: draft.color === color ? "" : color })
                }
              />
            ))}
          </div>
          {Array.from(
            { length: Math.min(3, draft.links.length + 1) },
            (_, index) => (
              <Input
                key={String(index)}
                aria-label={t("assist.url", { number: index + 1 })}
                placeholder="https://example.com/admin"
                value={draft.links[index] ?? ""}
                onChange={(event) => {
                  const updated = [...draft.links]
                  updated[index] = event.target.value
                  edit({ ...draft, links: updated })
                }}
              />
            ),
          )}
          {invalid && (
            <span className="text-sm text-destructive">
              {t("assist.invalidLink")}
            </span>
          )}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => edit(null)}>
              {t("popup.cancel")}
            </Button>
            <Button
              size="sm"
              disabled={invalid || !key}
              onClick={() => void save().catch(notifyError)}
            >
              {t("popup.add.save")}
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
