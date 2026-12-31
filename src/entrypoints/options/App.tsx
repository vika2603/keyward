import * as Icons from "lucide-react"
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { Announcer } from "@/components/keyward/announcer"
import { useAppearance } from "@/components/keyward/appearance"
import { hasOpenPopupLayer } from "@/components/keyward/open-layer"
import { changePage } from "@/components/keyward/page-transition"
import { usePasswordsAvailability } from "@/components/keyward/passwords-setup"
import { ViewHeader } from "@/components/keyward/view-header"
import { BusyButton } from "@/components/ui/button"
import { Toaster } from "@/components/ui/toast"
import { useAction } from "@/hooks/use-action"
import { t } from "@/lib/i18n"
import { CLOSE_PANEL_SETTINGS } from "@/lib/side-panel"
import { cn } from "@/lib/utils"
import { debugPages } from "./debug/pages"
import { EmailPage } from "./email-page"
import { GeneralPage } from "./general-page"
import { LoggingContext, useLogSettings } from "./log-options"
import {
  activityTitle,
  currentHash,
  inPanel,
  navigate,
  PageReady,
} from "./navigation"
import { OnboardPage, prepareSignIn } from "./onboard-page"
import { SettingsNavigation } from "./settings-navigation"
import type { SignInStart } from "./sign-in-start"
import { SiteFiles } from "./site-files"
import { SitesPage } from "./sites-page"
import { VaultsPage } from "./vaults-page"

const PAGES = [
  {
    hash: "vaults",
    title: () => t("options.vaults.title"),
    Icon: Icons.Vault,
    Page: VaultsPage,
  },
  {
    hash: "general",
    title: () => t("options.general.title"),
    Icon: Icons.SlidersHorizontal,
    Page: GeneralPage,
  },
  {
    hash: "email",
    title: () => t("options.email.title"),
    Icon: Icons.Mail,
    Page: EmailPage,
  },
  {
    hash: "sites",
    title: () => t("options.sites.title"),
    Icon: Icons.Globe,
    Page: SitesPage,
  },
  {
    hash: "diagnostics",
    title: activityTitle,
    Icon: Icons.ScrollText,
    Page: lazy(() => import("./activity/activity-page")),
    wide: true,
  },
  ...debugPages,
] as const

export function App() {
  const { language } = useAppearance()
  const [route, setRoute] = useState<string | SignInStart>(currentHash)

  useEffect(() => {
    let revision = 0
    const update = (event?: Event) => {
      const hash = currentHash()
      const request = ++revision
      if (hash !== "onboard") return setRoute(hash)
      void prepareSignIn().then((start) => {
        if (request !== revision) return
        const show = () => {
          if (request === revision) setRoute(start)
        }
        if (event) changePage(show)
        else show()
      })
    }
    if (currentHash() === "onboard") update()
    addEventListener("hashchange", update)
    return () => {
      revision++
      removeEventListener("hashchange", update)
    }
  }, [])

  useEffect(() => {
    if (!inPanel) return
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        hasOpenPopupLayer()
      )
        return
      event.preventDefault()
      if (currentHash() === "onboard") navigate("vaults")
      else leaveSettings()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  if (!language) return null
  return (
    // Toasts sit above a dialog's backdrop.
    <Toaster closeLabel={t("common.close")} viewportClassName="z-[60]">
      {typeof route !== "string" && <OnboardPage start={route} />}
      {typeof route === "string" && route !== "onboard" && (
        <Settings hash={route} />
      )}
      <Announcer />
    </Toaster>
  )
}

function leaveSettings() {
  window.parent.postMessage(CLOSE_PANEL_SETTINGS, location.origin)
}

function OpenSettingsTab() {
  const { busy, run } = useAction()
  const label = t("options.nav.openTab")
  async function open() {
    const { id: windowId } = await browser.windows.getCurrent()
    await browser.tabs.create({
      windowId,
      url: browser.runtime.getURL(`/options.html${location.hash}`),
    })
    if (windowId !== undefined) await browser.sidePanel?.close?.({ windowId })
  }
  return (
    <BusyButton
      size="icon-sm"
      variant="ghost"
      className="text-muted-foreground hover:text-foreground"
      actionLabel={label}
      icon={<Icons.Maximize2 />}
      busy={busy}
      onClick={() => void run(open)}
    />
  )
}

function Settings({ hash }: { hash: string }) {
  const lookupMemory = useRef({ host: "", expanded: false })
  const logging = useLogSettings()
  const pages = PAGES.filter(
    (item) => item.hash !== "diagnostics" || logging?.enabled,
  )
  const hiddenLog = hash === "diagnostics" && !logging?.enabled
  useEffect(() => {
    if (hiddenLog && logging) location.replace("#general")
  }, [hiddenLog, logging])
  // Old shortcut bookmarks open General with the keyboard section expanded.
  const requested = hash === "keys" || (hiddenLog && logging) ? "general" : hash
  const [shown, setShown] = useState(requested)
  const reveal = useCallback(() => {
    changePage(() => {
      if (currentHash() === hash) setShown(requested)
    })
  }, [hash, requested])
  useLayoutEffect(() => {
    if (shown === requested) window.scrollTo(0, 0)
  }, [shown, requested])
  const pageFor = (key: string) =>
    pages.find((candidate) => candidate.hash === key) ??
    (key === "diagnostics" ? PAGES[1] : PAGES[0])
  const page = pageFor(shown)
  // Keep the last setup result across settings tabs while checking again on return.
  const passwords = usePasswordsAvailability(
    hash !== "diagnostics" && pageFor(requested).hash === "vaults",
  )
  if (hiddenLog && shown === "diagnostics" && !logging) return null
  // Only the destination mounts alongside the current section. A newer hash
  // discards that pending tree, and a completed switch discards the old form.
  const section = (key: string) => {
    const target = pageFor(key)
    const pending = key !== shown
    const wide = "wide" in target
    let content: React.ReactNode
    if (target.hash === "vaults")
      content = <target.Page passwords={passwords} />
    else if (target.hash === "sites")
      content = <target.Page lookupMemory={lookupMemory} />
    else content = <target.Page />
    return (
      <div
        key={key}
        hidden={pending}
        className={cn(
          "@container/settings flex min-w-0 flex-1 flex-col",
          wide
            ? "[--page-width:1440px]"
            : "[--page-width:800px] [&>header]:mb-6",
          !(wide && inPanel) && "max-w-(--page-width)",
          // 100% excludes navigation. 50cqw is the center of the entire settings tab.
          inPanel
            ? "mx-auto w-full"
            : "mx-3 md:[--gutter:clamp(16px,4vw,48px)] md:mr-(--gutter) md:ml-[max(var(--gutter),100%-50cqw-var(--page-width)/2)]",
        )}
      >
        <PageReady value={pending ? reveal : null}>
          <Suspense
            fallback={
              <span role="status" className="sr-only">
                {t("common.loading")}
              </span>
            }
          >
            {content}
          </Suspense>
        </PageReady>
      </div>
    )
  }
  return (
    <div className="flex min-h-screen flex-col bg-background">
      {inPanel && (
        <ViewHeader
          title={page.title()}
          onBack={leaveSettings}
          className="sticky top-0 z-20 min-[520px]:inset-shadow-[0_-1px_var(--border)]"
        >
          {page.hash === "sites" && <SiteFiles />}
          <OpenSettingsTab />
        </ViewHeader>
      )}
      <div className="@container flex flex-1 flex-col min-[520px]:flex-row">
        <SettingsNavigation pages={pages} current={page.hash} />
        <main
          data-page=""
          aria-busy={requested !== shown}
          className={cn(
            "flex min-w-0 flex-1 flex-col",
            !inPanel && "py-4 md:py-6",
            !("wide" in page) &&
              (inPanel ? "px-4 pb-10 sm:px-5" : "pb-10 md:pt-8 md:pb-16"),
          )}
        >
          <LoggingContext value={logging}>
            {(requested === shown ? [shown] : [shown, requested]).map(section)}
          </LoggingContext>
        </main>
      </div>
    </div>
  )
}
