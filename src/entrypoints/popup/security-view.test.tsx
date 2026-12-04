// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { CrossVaultConflict } from "@/background/api"
import type { VaultInfo } from "@/lib/providers/types"
import { SecurityView } from "./security-view"

const WORK: VaultInfo = {
  id: "bitwarden:work",
  kind: "bitwarden",
  label: "Work",
  status: "ready",
}
const HOME: VaultInfo = { ...WORK, id: "bitwarden:home", label: "Home" }

/** Two logins of one vault and one of another, for one user name on one site. */
const CONFLICT: CrossVaultConflict = {
  site: "example.com",
  username: "alice",
  kind: "mismatch",
  entries: [
    {
      vault: WORK,
      login: { id: "mail", title: "Example Mail", username: "alice" },
      editable: true,
    },
    {
      vault: WORK,
      login: { id: "bank", title: "Example Bank", username: "alice" },
      editable: true,
    },
    {
      vault: HOME,
      login: { id: "home", title: "Example", username: "alice" },
      editable: true,
    },
  ],
}

/** How the background answers a conflict's sync. */
const background = vi.hoisted(() => ({
  syncConflict: (): Promise<unknown> => new Promise(() => {}),
  weak: [] as unknown[],
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string) => {
    if (type === "popup.securityAudit")
      return {
        weak: background.weak,
        reused: [],
        insecureHttp: [],
        conflicts: [CONFLICT],
        totalChecked: 3,
      }
    if (type === "popup.syncConflict") return background.syncConflict()
    if (type === "popup.checkBreach") return new Promise(() => {})
    return null
  },
}))

beforeEach(() => {
  background.weak = []
  // Site icons come from the browser's favicon cache, which a test does not have.
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No favicons"))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("security checkup", () => {
  it("names each conflicting login, so two from one vault differ", async () => {
    render(<SecurityView onBack={() => {}} onOpenLogin={() => {}} />)

    const mail = await screen.findByRole("button", { name: /Example Mail/ })
    const bank = screen.getByRole("button", { name: /Example Bank/ })
    expect(mail.textContent).toContain("Work")
    expect(bank.textContent).toContain("Work")
  })

  it("keeps the focus on Sync newer password while it runs", async () => {
    render(<SecurityView onBack={() => {}} onOpenLogin={() => {}} />)
    const sync = await screen.findByRole("button", {
      name: "Sync newer password",
    })

    sync.focus()
    fireEvent.click(sync)

    await waitFor(() => expect(sync.getAttribute("aria-busy")).toBe("true"))
    expect(sync.matches(":disabled")).toBe(false)
    expect(sync.getAttribute("aria-disabled")).toBe("true")
    expect(document.activeElement).toBe(sync)
  })

  it("keeps the focus on a login's breach check while it runs", async () => {
    background.weak = [
      {
        vault: WORK,
        login: { id: "mail", title: "Example Mail", username: "alice" },
        score: 1,
        changePasswordUrl: null,
      },
    ]
    render(<SecurityView onBack={() => {}} onOpenLogin={() => {}} />)
    const check = await screen.findByRole("button", {
      name: "Check for breaches (HIBP)",
    })

    check.focus()
    fireEvent.click(check)

    await waitFor(() => expect(check.getAttribute("aria-busy")).toBe("true"))
    expect(check.matches(":disabled")).toBe(false)
    expect(document.activeElement).toBe(check)
  })
})
