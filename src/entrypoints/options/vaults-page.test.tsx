// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import type { AccountSummary } from "@/lib/providers/bitwarden/bitwarden-provider"
import { VaultsPage } from "./vaults-page"

/** The accounts the page's request for Bitwarden accounts answers with. */
const background = vi.hoisted(() => ({ accounts: [] as unknown[] }))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string) => {
    if (type === "bitwarden.accounts") return background.accounts
    if (type === "apple.checkSetup") return { reached: true }
    return null
  },
}))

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
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("Vaults settings", () => {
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
})
