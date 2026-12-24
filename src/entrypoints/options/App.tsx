import {
  GlobeIcon,
  MailIcon,
  SlidersHorizontalIcon,
  VaultIcon,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import keywardIcon from "@/assets/icon.svg"
import { Announcer } from "@/components/keyward/announcer"
import { useAppearance } from "@/components/keyward/appearance"
import { usePasswordsAvailability } from "@/components/keyward/passwords-setup"
import { Toaster } from "@/components/ui/toast"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { EmailPage } from "./email-page"
import { GeneralPage } from "./general-page"
import { currentHash } from "./navigation"
import { OnboardPage } from "./onboard-page"
import { SitesPage } from "./sites-page"
import { VaultsPage } from "./vaults-page"

const PAGES = [
  {
    hash: "vaults",
    titleKey: "options.vaults.title",
    Icon: VaultIcon,
    Page: VaultsPage,
  },
  {
    hash: "general",
    titleKey: "options.general.title",
    Icon: SlidersHorizontalIcon,
    Page: GeneralPage,
  },
  {
    hash: "email",
    titleKey: "options.email.title",
    Icon: MailIcon,
    Page: EmailPage,
  },
  {
    hash: "sites",
    titleKey: "options.sites.title",
    Icon: GlobeIcon,
    Page: SitesPage,
  },
] as const

export function App() {
  const { language } = useAppearance()
  const [hash, setHash] = useState(currentHash)

  useEffect(() => {
    const update = () => {
      setHash(currentHash())
      window.scrollTo(0, 0)
    }
    addEventListener("hashchange", update)
    return () => removeEventListener("hashchange", update)
  }, [])

  if (!language) return null
  return (
    // Toasts sit above a dialog's backdrop.
    <Toaster closeLabel={t("common.close")} viewportClassName="z-[60]">
      {hash === "onboard" ? <OnboardPage /> : <Settings hash={hash} />}
      <Announcer />
    </Toaster>
  )
}

function Settings({ hash }: { hash: string }) {
  const lookupMemory = useRef({ host: "", expanded: false })
  // Old shortcut bookmarks open General with the keyboard section expanded.
  const activeHash = hash === "keys" ? "general" : hash
  const page =
    PAGES.find((candidate) => candidate.hash === activeHash) ?? PAGES[0]
  // Keep the last setup result across settings tabs while checking again on return.
  const passwords = usePasswordsAvailability(page.hash === "vaults")
  let content: React.ReactNode
  if (page.hash === "vaults") content = <page.Page passwords={passwords} />
  else if (page.hash === "sites")
    content = <page.Page lookupMemory={lookupMemory} />
  else content = <page.Page key={hash} />
  const { version } = browser.runtime.getManifest()
  return (
    <div className="flex min-h-screen flex-col bg-canvas md:flex-row">
      <nav
        aria-label={t("options.nav.label")}
        className="flex flex-col gap-4 border-b border-sidebar-border bg-sidebar p-4 md:pt-6 md:sticky md:top-0 md:h-svh md:w-64 md:shrink-0 md:self-start md:overflow-y-auto md:border-r md:border-b-0"
      >
        <div className="flex items-center gap-3 px-3 pt-1.5 pb-2">
          <img
            src={keywardIcon}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="size-9 shrink-0"
          />
          <div className="flex flex-col gap-1 leading-none">
            <span className="flex items-baseline gap-2">
              <span className="wordmark">Keyward</span>
              <span className="text-[13px] text-muted-foreground">
                {t("options.nav.heading")}
              </span>
            </span>
            <span className="text-xs text-muted-foreground tabular-nums">
              {t("options.nav.version", { version })}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-1 md:flex-col">
          {PAGES.map((navPage) => {
            const active = navPage === page
            return (
              <a
                key={navPage.hash}
                href={`#${navPage.hash}`}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-sm leading-5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
                  active &&
                    "bg-sidebar-accent text-sidebar-accent-foreground md:font-semibold hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                )}
              >
                <navPage.Icon
                  className="size-4.5 shrink-0"
                  aria-hidden="true"
                />
                {t(navPage.titleKey)}
              </a>
            )
          })}
        </div>
      </nav>
      <main className="min-w-0 flex-1 px-[clamp(16px,4vw,48px)] pt-8 pb-16">
        <div className="mx-auto flex max-w-[720px] flex-col gap-6">
          {content}
        </div>
      </main>
    </div>
  )
}
