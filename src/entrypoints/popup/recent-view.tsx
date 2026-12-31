import { useEffect } from "react"
import { callBackground } from "@/background/api"
import { LoginLabel } from "@/components/keyward/login-label"
import { notifyError } from "@/components/keyward/notify"
import { SiteIcon } from "@/components/keyward/site-icon"
import { Button } from "@/components/ui/button"
import { useAction } from "@/hooks/use-action"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { t } from "@/lib/i18n"
import { onVaultLock } from "@/lib/popup-session"
import { BackHeader, useOpenOptions } from "./header"
import { RetryLoad } from "./retry-load"
import type { View } from "./views"

export function RecentView(props: {
  onBack: () => void
  onNavigate: (view: View) => void
}) {
  const openOptions = useOpenOptions()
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

  return (
    <>
      <BackHeader
        focusTitle
        title={t("popup.recent.title")}
        onBack={props.onBack}
      >
        {!!data?.entries.length && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() =>
              void run(() =>
                callBackground("popup.recent", { action: "clear" }),
              )
            }
          >
            {t("popup.history.clearAll")}
          </Button>
        )}
      </BackHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-4">
        {error && !data ? <RetryLoad onRetry={reload} /> : null}
        {data && (
          <>
            {!data.enabled && (
              <div className="flex flex-col items-center gap-3 py-8 text-sm text-muted-foreground">
                {t("popup.recent.off")}
                <Button
                  size="sm"
                  onClick={() => openOptions("general?section=recent")}
                >
                  {t("popup.recent.configure")}
                </Button>
              </div>
            )}
            {data.enabled && !data.entries.length && (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {t("popup.recent.empty")}
              </p>
            )}
            {data.entries.map(({ vault, loginId, host, username }) => (
              <button
                type="button"
                key={JSON.stringify([vault.id, loginId])}
                className="group/row mt-1 flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left outline-none hover:bg-accent focus-visible:bg-accent-pressed focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-brand-ink/25"
                onClick={() =>
                  props.onNavigate({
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
