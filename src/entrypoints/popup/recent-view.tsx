import { useEffect } from "react"
import { callBackground } from "@/background/api"
import { LoginLabel } from "@/components/keyward/login-label"
import { notifyError } from "@/components/keyward/notify"
import { SiteIcon } from "@/components/keyward/site-icon"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { useAction } from "@/hooks/use-action"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { t } from "@/lib/i18n"
import { onVaultLock } from "@/lib/popup-session"
import { BackHeader } from "./header"
import { RetryLoad } from "./retry-load"
import type { View } from "./views"

export function RecentView({
  onBack,
  onNavigate,
}: {
  onBack: () => void
  onNavigate: (view: View) => void
}) {
  const { data, error, reload, update } = useBackgroundQuery(
    "popup.recent",
    { action: "list" },
    { onError: notifyError },
  )
  const { busy, run } = useAction()
  useEffect(
    () =>
      onVaultLock((id) => {
        update((state) => ({
          ...state,
          entries: state.entries.filter((item) => item.vaultId !== id),
        }))
        reload()
      }),
    [update, reload],
  )
  useEffect(() => {
    const refresh = (changes: Record<string, unknown>, area: string) => {
      if (
        (area === "session" && "recentFills" in changes) ||
        (area === "local" && "rememberRecentFills" in changes)
      )
        reload()
    }
    browser.storage.onChanged.addListener(refresh)
    return () => browser.storage.onChanged.removeListener(refresh)
  }, [reload])

  function change(action: "clear" | "enable" | "disable") {
    void run(() => callBackground("popup.recent", { action }))
  }
  const label = t("popup.recent.remember")
  return (
    <>
      <BackHeader focusTitle title={t("popup.recent.title")} onBack={onBack}>
        {!!data?.entries.length && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => change("clear")}
          >
            {t("popup.history.clearAll")}
          </Button>
        )}
      </BackHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-2">
        {error && !data ? <RetryLoad onRetry={reload} /> : null}
        {data && (
          <>
            <div className="mx-2 flex items-center justify-between gap-3 border-b py-4 text-sm">
              {label}
              <Switch
                aria-label={label}
                checked={data.enabled}
                disabled={busy}
                onCheckedChange={(checked) =>
                  change(checked ? "enable" : "disable")
                }
              />
            </div>
            {data.enabled && !data.entries.length && (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {t("popup.recent.empty")}
              </p>
            )}
            {data.entries.map(({ vault, loginId, host, username }) => (
              <button
                type="button"
                key={JSON.stringify([vault.id, loginId])}
                className="group/row mt-1 flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-accent focus-visible:bg-accent"
                onClick={() =>
                  onNavigate({
                    name: "detail",
                    fromRecent: true,
                    vault,
                    login: { id: loginId, username, title: host, host },
                  })
                }
              >
                <SiteIcon host={host} text={host} className="size-7" />
                <LoginLabel
                  primary={username}
                  detail={[host, vault.label || "Passwords"].join(" · ")}
                  compact={false}
                />
              </button>
            ))}
          </>
        )}
      </div>
    </>
  )
}
