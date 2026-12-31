// @vitest-environment happy-dom

import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { Announcer } from "@/components/keyward/announcer"
import { usePasswordsAvailability } from "@/components/keyward/passwords-setup"
import {
  findButton,
  mockBackground,
  render,
} from "@/components/keyward/test-support"
import { t } from "@/lib/i18n"
import type { AccountSummary } from "@/lib/providers/bitwarden/bitwarden-provider"
import { updateSettings } from "@/lib/settings"
import { VaultsPage as Page } from "./vaults-page"

function VaultsPage() {
  const passwords = usePasswordsAvailability()
  return <Page passwords={passwords} />
}

/** The accounts the page's request for Bitwarden accounts answers with, and how a sync ends. */
const background = {
  accounts: [] as unknown[],
  sync: (): Promise<unknown> => Promise.resolve(null),
  appleSetup: { reached: true } as unknown,
}

mockBackground(async (type) => {
  if (type === "bitwarden.accounts") return background.accounts
  if (type === "apple.checkSetup") return background.appleSetup
  if (type === "bitwarden.sync") return background.sync()
  return null
})

const NOW = new Date(2026, 11, 5, 15, 0)

function account(email: string, syncedAt: Date): AccountSummary {
  return {
    id: email,
    vaultId: `bitwarden:${email}`,
    email,
    server: "https://vault.bitwarden.com",
    name: "",
    label: email,
    labelLines: [email],
    unlocked: true,
    syncedAt: syncedAt.getTime(),
  }
}

beforeEach(() => {
  fakeBrowser.reset()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
})

describe("Vaults settings", () => {
  it("shows each server once when the same email is used on two servers", async () => {
    const email = "reader@example.test"
    background.accounts = ["first.example.test", "second.example.test"].map(
      (host) => ({
        ...account(email, NOW),
        id: host,
        server: `https://${host}`,
        label: `${email} · ${host}`,
        labelLines: [email, host],
      }),
    )
    const { container } = render(<VaultsPage />)
    expect(await screen.findAllByText(email)).toHaveLength(2)
    for (const host of ["first.example.test", "second.example.test"]) {
      expect(container.textContent?.split(host)).toHaveLength(2)
      const actions = screen.getByRole("group", { name: `${email} · ${host}` })
      expect(
        within(actions).getByRole("button", { name: "Sign out" }),
      ).toBeTruthy()
    }
  })

  it("shows the date of a sync from before today, and only the time of today's", async () => {
    background.accounts = [
      account("today@example.com", new Date(2026, 11, 5, 9, 30)),
      account("earlier@example.com", new Date(2026, 11, 2, 9, 30)),
    ]
    render(<VaultsPage />)

    const details = (await screen.findAllByText(/Synced/)).map((element) =>
      (element.textContent ?? "").replace(/\s/g, " "),
    )
    expect(details).toHaveLength(2)
    const [todayDetail, earlierDetail] = details
    expect(todayDetail).toContain("9:30")
    expect(todayDetail).not.toContain("Dec")
    expect(earlierDetail).toContain("Dec 2, 2026")
    expect(earlierDetail).toContain("9:30")
  })

  it("keeps the focus on an account's Sync while it runs and tells a screen reader it synced", async () => {
    background.accounts = [
      account("today@example.com", new Date(2026, 11, 5, 9, 30)),
    ]
    let finishSync = () => {}
    background.sync = () =>
      new Promise((resolve) => {
        finishSync = () => resolve(null)
      })
    render(
      <>
        <VaultsPage />
        <Announcer />
      </>,
    )
    const sync = await findButton("Sync now")
    const region = screen.getByRole("status")

    sync.focus()
    fireEvent.click(sync)
    await waitFor(() => expect(sync.getAttribute("aria-busy")).toBe("true"))
    expect(sync.matches(":disabled")).toBe(false)
    expect(document.activeElement).toBe(sync)

    finishSync()
    await within(region).findByText("Synced.")
    expect(document.activeElement).toBe(sync)
  })
})

describe("the Passwords section", () => {
  beforeEach(() => {
    background.accounts = []
    background.appleSetup = { reached: true }
  })

  /** Renders the page on `os` and waits until it has drawn the Bitwarden section. */
  async function renderOn(os: string): Promise<void> {
    vi.spyOn(fakeBrowser.runtime, "getPlatformInfo").mockImplementation(
      (async () => ({ os, arch: "arm64", nacl_arch: "arm" })) as never,
    )
    render(<VaultsPage />)
    await screen.findByText(t("options.vaults.bitwarden.signIn"))
  }

  const passwordsSwitch = () =>
    screen.queryByRole("switch", { name: t("options.vaults.apple.toggle") })

  it("shows on a Mac only, unless it is still on elsewhere", async () => {
    await renderOn("win")
    expect(passwordsSwitch()).toBeNull()
    cleanup()

    await updateSettings({ appleEnabled: true })
    await renderOn("win")
    await waitFor(() => expect(passwordsSwitch()).not.toBeNull())
  })

  it("offers the setup before its switch, and the removal once it is set up", async () => {
    background.appleSetup = {
      reached: false,
      problem: "notSetUp",
      error: "Not set up",
    }
    await renderOn("mac")
    await findButton(t("options.vaults.apple.setUp"))
    expect(passwordsSwitch()).toBeNull()
    cleanup()

    background.appleSetup = { reached: true }
    await renderOn("mac")
    await screen.findByText(t("options.vaults.apple.removal.title"))
    expect(passwordsSwitch()).not.toBeNull()
  })
})
