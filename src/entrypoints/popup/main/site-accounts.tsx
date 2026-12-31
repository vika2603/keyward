import { type ReactNode, useState } from "react"
import { callBackground, type VaultView } from "@/background/api"
import { notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import { t } from "@/lib/i18n"
import { SiteHeadingHost } from "../navigation-context"

interface SiteAccount {
  vaultId: string
  loginId: string
  pinned: boolean
}

function siteAccounts(views: readonly VaultView[]) {
  const groups = new Map<string, SiteAccount[]>()
  for (const vault of views)
    for (const login of vault.logins) {
      if (!login.username) continue
      const entries = groups.get(login.username) ?? []
      entries.push({
        vaultId: vault.id,
        loginId: login.id,
        pinned: login.pinned === true,
      })
      groups.set(login.username, entries)
    }
  return [...groups].filter(
    ([, entries]) =>
      entries.length >= 2 &&
      entries.length <= 20 &&
      new Set(entries.map((entry) => entry.vaultId)).size === entries.length,
  )
}

type CompareState = "same" | "different" | "missing" | "open" | "busy"
export function SiteAccounts(props: {
  views: readonly VaultView[]
  host?: string
  render: (view: VaultView) => ReactNode
}) {
  const { views } = props
  const [results, update] = useState<{
    source: readonly VaultView[]
    values: Map<string, CompareState>
  }>()
  const matches = props.host && views.length > 1 ? siteAccounts(views) : []
  const values =
    results?.source === views ? results.values : new Map<string, CompareState>()
  const hidden = new Set<string>()
  const busy = [...values.values()].includes("busy")
  const controls = matches.map(([username, entries]) => {
    const result = values.get(username)
    const set = (next: CompareState | null) => {
      update((current) => {
        const updated = new Map(current?.source === views ? current.values : [])
        if (next) updated.set(username, next)
        else updated.delete(username)
        return { source: views, values: updated }
      })
    }
    if (result === "same") {
      const kept = entries.find((entry) => entry.pinned) ?? entries[0]
      for (const entry of entries)
        if (entry !== kept)
          hidden.add(JSON.stringify([entry.vaultId, entry.loginId]))
    }
    const check = () => {
      if (result === "same") return set("open")
      if (result === "open") return set("same")
      if (!props.host) return
      set("busy")
      void callBackground("popup.compareSite", {
        host: props.host,
        username,
        entries: entries.map(({ vaultId, loginId }) => ({ vaultId, loginId })),
      }).then(set, (error) => {
        set(null)
        notifyError(error)
      })
    }
    const titles = {
      same: t("assist.same"),
      open: t("assist.fold"),
      different: t("assist.different"),
      missing: t("assist.missing"),
      busy: t("assist.wait"),
    }
    const label = result ? titles[result] : t("assist.compare")
    return (
      <div key={username} className="flex items-center gap-2 py-1 pr-4 pl-6">
        <span className="min-w-0 flex-1 truncate text-sm" title={username}>
          {username} · {entries.length}
        </span>
        <Button
          size="sm"
          variant="ghost"
          className="text-brand-ink"
          disabled={busy}
          onClick={check}
        >
          {label}
        </Button>
      </div>
    )
  })
  const visible = hidden.size
    ? views.flatMap((view) => {
        const logins = view.logins.filter(
          (login) => !hidden.has(JSON.stringify([view.id, login.id])),
        )
        return logins.length || view.notes?.length ? [{ ...view, logins }] : []
      })
    : views
  return (
    <SiteHeadingHost value={props.host}>
      {controls}
      {visible.map(props.render)}
    </SiteHeadingHost>
  )
}
