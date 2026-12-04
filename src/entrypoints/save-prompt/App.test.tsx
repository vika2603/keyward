// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PromptState } from "@/background/api"
import type { VaultInfo } from "@/lib/providers/types"
import { App } from "./App"

/** What the frame asks the background, and how the test answers. */
const overlay = vi.hoisted(() => ({
  requests: [] as [string, unknown][],
  answer: (_type: string, _payload: unknown): unknown => null,
}))

vi.mock("@/components/keyward/overlay-frame", () => ({
  callOverlay: async (type: string, payload: unknown) => {
    overlay.requests.push([type, payload])
    return overlay.answer(type, payload)
  },
  useClickGuard: () => () => true,
  useReportHeight: () => {},
}))

// The site icon reads the browser's favicon cache, which happy-dom does not have.
vi.mock("@/components/keyward/site-icon", () => ({ SiteIcon: () => null }))

const LOCKED_BITWARDEN: VaultInfo = {
  id: "bw",
  kind: "bitwarden",
  label: "user@example.com",
  status: "locked",
}
const PASSWORDS: VaultInfo = {
  id: "apple",
  kind: "apple",
  label: "Passwords",
  status: "ready",
}
const WORK: VaultInfo = {
  id: "work",
  kind: "bitwarden",
  label: "work@example.com",
  status: "ready",
}

const requested = (type: string) =>
  overlay.requests
    .filter(([each]) => each === type)
    .map(([, payload]) => payload)

function showPrompt(state: Partial<PromptState>) {
  const full: PromptState = {
    mode: "save",
    username: "user@example.com",
    password: "secret",
    host: "example.com",
    targets: [],
    defaultTarget: null,
    lockedVaults: [],
    updateVault: null,
    ...state,
  }
  overlay.answer = (type) => {
    if (type === "prompt.state") return full
    if (type === "prompt.folders") return []
    if (type === "prompt.unlockAndSave") return { completed: true }
    return null
  }
  render(<App />)
}

beforeEach(() => {
  overlay.requests = []
})
afterEach(cleanup)

describe("save prompt", () => {
  it("is a dialog named by its question", async () => {
    showPrompt({ targets: [WORK], defaultTarget: "work" })
    expect(
      await screen.findByRole("dialog", { name: "Save this login?" }),
    ).toBeTruthy()
  })

  it("leaves the focus on the page when it asks for a locked vault's master password", async () => {
    showPrompt({ mode: "locked", lockedVaults: [LOCKED_BITWARDEN] })
    const master = await screen.findByLabelText("Master password")
    expect(document.activeElement).not.toBe(master)
  })

  it("saves to the vaults left checked, with the edited login and name", async () => {
    showPrompt({
      targets: [PASSWORDS, WORK],
      defaultTarget: "apple",
      defaultTargets: ["apple", "work"],
    })
    fireEvent.click(await screen.findByText("Passwords"))
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("checkbox")
          .map((box) => box.getAttribute("aria-checked")),
      ).toEqual(["false", "true"]),
    )
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "edited@example.com" },
    })
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Work login" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(requested("prompt.confirm")).toHaveLength(1))
    expect(requested("prompt.confirm")[0]).toEqual({
      targetId: "work",
      targetIds: ["work"],
      username: "edited@example.com",
      password: "secret",
      name: "Work login",
      folderId: null,
    })
  })

  it("unlocks the chosen Bitwarden vault with its master password and saves", async () => {
    showPrompt({ mode: "locked", lockedVaults: [LOCKED_BITWARDEN] })
    const master = await screen.findByLabelText("Master password")
    const unlock = screen.getByRole("button", { name: "Unlock and save" })
    expect(unlock).toHaveProperty("disabled", true)
    fireEvent.change(master, { target: { value: "master secret" } })
    fireEvent.click(unlock)
    await waitFor(() =>
      expect(requested("prompt.unlockAndSave")).toEqual([
        {
          vaultId: "bw",
          masterPassword: "master secret",
          username: "user@example.com",
          password: "secret",
          name: "",
        },
      ]),
    )
  })
})
