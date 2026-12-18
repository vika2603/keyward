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
import { formatDate } from "@/components/keyward/format"
import { Toaster } from "@/components/ui/toast"
import { RequestError } from "@/lib/messaging"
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

/** Another account kept in both vaults with different passwords. */
const SHOP: CrossVaultConflict = {
  site: "shop.example",
  username: "alice",
  kind: "mismatch",
  entries: [
    {
      vault: HOME,
      login: { id: "shop-home", title: "Shop", username: "alice" },
      editable: true,
    },
    {
      vault: WORK,
      login: { id: "shop-work", title: "Shop", username: "alice" },
      editable: true,
    },
  ],
}

const reportOf = (conflicts: CrossVaultConflict[]) => ({
  weak: [],
  reused: [],
  insecureHttp: [],
  conflicts,
  totalChecked: 3,
})

/** What the view asks the background, and how the test answers. */
const background = vi.hoisted(() => ({
  requests: [] as [string, unknown][],
  /** The conflicts of each audit, the first answer first; the last one answers every later audit. */
  audits: [] as unknown[][],
  syncConflict: (_payload: unknown): Promise<unknown> => new Promise(() => {}),
  weak: [] as unknown[],
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string, payload: unknown) => {
    background.requests.push([type, payload])
    if (type === "popup.securityAudit") {
      const conflicts =
        background.audits.length > 1
          ? background.audits.shift()
          : background.audits[0]
      return {
        ...reportOf((conflicts ?? []) as CrossVaultConflict[]),
        weak: background.weak,
      }
    }
    if (type === "popup.syncConflict") return background.syncConflict(payload)
    if (type === "popup.checkBreach") return new Promise(() => {})
    return null
  },
}))

const requested = (type: string) =>
  background.requests.filter(([each]) => each === type)

/** The Sync newer password button of the conflict listed for `site`: the first one after its name. */
async function syncButtonOf(site: string): Promise<HTMLElement> {
  const siteName = await screen.findByText(site)
  const button = screen
    .getAllByRole("button", { name: "Sync newer password" })
    .find(
      (each) =>
        siteName.compareDocumentPosition(each) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    )
  if (!button) throw new Error(`No sync button for ${site}`)
  return button
}

beforeEach(() => {
  background.weak = []
  background.requests = []
  background.audits = [[CONFLICT]]
  background.syncConflict = () => new Promise(() => {})
  // Site icons come from the browser's favicon cache, which a test does not have.
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No favicons"))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("security checkup", () => {
  it("keeps matching item IDs in separate accounts distinct when filtering", async () => {
    background.weak = [WORK, HOME].map((vault) => ({
      vault,
      login: { id: "same", title: "Portal", username: "alex" },
      changePasswordUrl: null,
    }))
    render(<SecurityView onBack={() => {}} onOpenLogin={() => {}} />)
    fireEvent.click(await screen.findByRole("button", { name: /Weak 2/ }))
    expect(screen.getAllByRole("button", { name: /Portal/ })).toHaveLength(2)
    expect(screen.getByRole("button", { name: /Portal.*Work/ })).toBeTruthy()
    expect(screen.getByRole("button", { name: /Portal.*Home/ })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Example Mail/ })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "All" }))
    expect(screen.getByRole("button", { name: /Example Mail/ })).toBeTruthy()
  })

  it("names each conflicting login, so two from one vault differ", async () => {
    render(<SecurityView onBack={() => {}} onOpenLogin={() => {}} />)

    const mail = await screen.findByRole("button", { name: /Example Mail/ })
    const bank = screen.getByRole("button", { name: /Example Bank/ })
    expect(mail.textContent).toContain("Work")
    expect(bank.textContent).toContain("Work")
  })

  it("dates a password never changed by its item's creation, not its last edit", async () => {
    const created = Date.UTC(2026, 0, 1)
    const renamed = Date.UTC(2026, 11, 1)
    background.audits = [
      [
        {
          ...SHOP,
          entries: [
            {
              ...(SHOP.entries[0] as CrossVaultConflict["entries"][number]),
              passwordModified: Date.UTC(2026, 2, 1),
            },
            {
              ...(SHOP.entries[1] as CrossVaultConflict["entries"][number]),
              created,
              modified: renamed,
            },
          ],
        },
      ],
    ]
    render(<SecurityView onBack={() => {}} onOpenLogin={() => {}} />)

    const rows = await screen.findAllByRole("button", { name: /^Shop/ })
    expect(rows[1]?.textContent).toContain(formatDate(created))
    expect(rows[1]?.textContent).not.toContain(formatDate(renamed))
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
      name: "More actions",
    })
    check.focus()
    fireEvent.keyDown(check, { key: "ArrowDown" })
    const action = await screen.findByRole("menuitem", {
      name: /Check for breaches/,
    })
    expect(action.textContent).toContain("hash prefix")
    fireEvent.click(action)

    await waitFor(() => expect(check.getAttribute("aria-busy")).toBe("true"))
    expect(check.matches(":disabled")).toBe(false)
    await waitFor(() => expect(document.activeElement).toBe(check))
  })

  it("syncs the other logins after one refuses the password, and reports both once", async () => {
    background.syncConflict = async (payload) => {
      const { targetLoginId } = payload as { targetLoginId: string }
      if (targetLoginId === "bank")
        throw new RequestError("Read-only item", "notEditable")
      return null
    }
    render(
      <Toaster>
        <SecurityView onBack={() => {}} onOpenLogin={() => {}} />
      </Toaster>,
    )

    fireEvent.click(await syncButtonOf("example.com"))

    expect(await screen.findByText("Synced password to Home.")).not.toBeNull()
    expect(
      await screen.findByText("This login can't be changed here."),
    ).not.toBeNull()
    expect(
      requested("popup.syncConflict").map(([, payload]) => payload),
    ).toEqual([
      {
        sourceVaultId: WORK.id,
        sourceLoginId: "mail",
        targetVaultId: WORK.id,
        targetLoginId: "bank",
      },
      {
        sourceVaultId: WORK.id,
        sourceLoginId: "mail",
        targetVaultId: HOME.id,
        targetLoginId: "home",
      },
    ])
    await waitFor(() =>
      expect(requested("popup.securityAudit")).toHaveLength(2),
    )
  })

  it("names every vault that took the password in one toast", async () => {
    background.syncConflict = async () => null
    render(
      <Toaster>
        <SecurityView onBack={() => {}} onOpenLogin={() => {}} />
      </Toaster>,
    )

    fireEvent.click(await syncButtonOf("example.com"))

    expect(
      await screen.findByText("Synced password to Work and Home."),
    ).not.toBeNull()
  })

  it("moves the focus to the next conflict's button once a synced conflict loses its own", async () => {
    background.syncConflict = async () => null
    background.audits = [
      [CONFLICT, SHOP],
      [SHOP, { ...CONFLICT, kind: "duplicate" }],
    ]
    render(<SecurityView onBack={() => {}} onOpenLogin={() => {}} />)
    const sync = await syncButtonOf("example.com")

    sync.focus()
    fireEvent.click(sync)

    const next = await syncButtonOf("shop.example")
    await waitFor(() => expect(document.activeElement).toBe(next))
  })

  it("moves the focus to the section heading when no conflict is left to sync", async () => {
    background.syncConflict = async () => null
    background.audits = [[CONFLICT], [{ ...CONFLICT, kind: "duplicate" }]]
    render(<SecurityView onBack={() => {}} onOpenLogin={() => {}} />)
    const sync = await syncButtonOf("example.com")

    sync.focus()
    fireEvent.click(sync)

    const heading = await screen.findByRole("heading", { name: /Cross-vault/ })
    await waitFor(() => expect(document.activeElement).toBe(heading))
  })
})
