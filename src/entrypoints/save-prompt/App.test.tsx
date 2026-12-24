// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PromptState } from "@/background/api"
import { Announcer } from "@/components/keyward/announcer"
import { VaultError, type VaultInfo } from "@/lib/providers/types"
import { App } from "./App"

/** What the frame asks the background, and how the test answers. */
const overlay = vi.hoisted(() => ({
  requests: [] as [string, unknown][],
  answer: (_type: string, _payload: unknown): unknown => null,
  /** Hands the focus to the frame, as the content script does with the session token. */
  focus: () => {},
}))

vi.mock("@/components/keyward/overlay-frame", () => ({
  callOverlay: async (type: string, payload: unknown) => {
    overlay.requests.push([type, payload])
    return overlay.answer(type, payload)
  },
  onOverlayFocus: (onFocus: () => void) => {
    overlay.focus = onFocus
    return () => {}
  },
  useClickGuard: () => (action: () => void) => action(),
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
const HOME: VaultInfo = {
  id: "home",
  kind: "bitwarden",
  label: "home@example.com",
  status: "ready",
}

const requested = (type: string) =>
  overlay.requests
    .filter(([each]) => each === type)
    .map(([, payload]) => payload)

function promptStateOf(state: Partial<PromptState>): PromptState {
  return {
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
}

function showPrompt(state: Partial<PromptState>) {
  const full = promptStateOf(state)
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

  it("announces its question once the page shows its frame", async () => {
    const shownHeight = window.innerHeight
    // The content script holds the frame at a height of 0 until the prompt reports its own.
    window.innerHeight = 0
    try {
      render(<Announcer />)
      showPrompt({ mode: "update", updateVault: WORK })
      const status = screen.getByRole("status")
      await screen.findByRole("heading", { name: "Update the saved password?" })
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(status.textContent).toBe("")

      window.innerHeight = shownHeight
      window.dispatchEvent(new Event("resize"))
      await waitFor(() =>
        expect(status.textContent).toBe("Update the saved password?"),
      )
    } finally {
      window.innerHeight = shownHeight
    }
  })

  it("moves the focus to its first field when the content script hands it the focus", async () => {
    showPrompt({ targets: [WORK], defaultTarget: "work" })
    const username = await screen.findByLabelText("Username")
    overlay.focus()
    expect(document.activeElement).toBe(username)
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
    expect(screen.queryByLabelText("Name")).toBeNull()
    const more = screen.getByRole("button", { name: "More options" })
    fireEvent.click(more)
    fireEvent.change(await screen.findByLabelText("Name"), {
      target: { value: "Work login" },
    })
    // What was typed counts after the section is folded again.
    fireEvent.click(more)
    await waitFor(() => expect(screen.queryByLabelText("Name")).toBeNull())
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

  it("sends one save when Save is pressed again before the prompt shows it is busy", async () => {
    showPrompt({ targets: [WORK], defaultTarget: "work" })
    await screen.findByRole("heading", { name: "Save this login?" })
    const save = screen.getByRole("button", { name: "Save" })

    // Both presses land before the prompt renders again, as a fast double press can.
    act(() => {
      save.click()
      save.click()
    })

    expect(requested("prompt.confirm")).toHaveLength(1)
  })

  it("says why the save confirmed before the page loaded again failed", async () => {
    showPrompt({ targets: [WORK], defaultTarget: "work", failure: "network" })
    const notice = await screen.findByRole("alert")
    expect(notice.textContent).toBe("Can't reach the server.")
  })

  it("offers only the vaults that did not save the login after a save failed, keeping the edited login", async () => {
    let state = promptStateOf({
      targets: [WORK, HOME],
      defaultTarget: "work",
      defaultTargets: ["work", "home"],
    })
    overlay.answer = (type) => {
      if (type === "prompt.state") return state
      if (type === "prompt.folders") return []
      if (type === "prompt.confirm" && requested(type).length === 1) {
        // The work vault saved the login before the home vault failed.
        state = {
          ...state,
          targets: [HOME],
          defaultTarget: "home",
          defaultTargets: ["home"],
        }
        throw new Error("The home vault refused")
      }
      return null
    }
    render(<App />)
    fireEvent.change(await screen.findByLabelText("Username"), {
      target: { value: "edited@example.com" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    await screen.findByText("Something went wrong.")
    await waitFor(() =>
      expect(screen.queryByText("work@example.com")).toBeNull(),
    )
    expect(screen.getByLabelText("Username")).toHaveProperty(
      "value",
      "edited@example.com",
    )
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(requested("prompt.confirm")).toHaveLength(2))
    expect(requested("prompt.confirm")[1]).toMatchObject({
      targetIds: ["home"],
      username: "edited@example.com",
    })
  })

  it("shows the unlock running on its button and keeps the master password as typed meanwhile", async () => {
    const state = promptStateOf({
      mode: "locked",
      lockedVaults: [LOCKED_BITWARDEN],
    })
    overlay.answer = (type) => {
      if (type === "prompt.state") return state
      if (type === "prompt.unlockAndSave") return new Promise(() => {})
      return null
    }
    render(<App />)
    const master = await screen.findByLabelText("Master password")
    const unlock = screen.getByRole("button", { name: "Unlock and save" })
    expect(unlock.getAttribute("aria-busy")).toBeNull()
    fireEvent.change(master, { target: { value: "master secret" } })
    fireEvent.click(unlock)
    await waitFor(() => expect(unlock.getAttribute("aria-busy")).toBe("true"))
    expect(master).toHaveProperty("readOnly", true)
  })

  it("speaks of a confirmation on the Mac only once a save waits for one", async () => {
    const locked: VaultInfo = { ...PASSWORDS, status: "locked" }
    let handOver = (_answer: { completed: boolean }) => {}
    const state = promptStateOf({
      mode: "locked",
      lockedVaults: [locked],
      defaultTarget: "apple",
    })
    overlay.answer = (type) => {
      if (type === "prompt.state") return state
      if (type === "prompt.unlockAndSave")
        return new Promise((resolve) => {
          handOver = resolve
        })
      return null
    }
    const notice = "Confirm saving in the window on your Mac."
    render(<App />)
    const pair = await screen.findByRole("button", { name: "Pair and save" })

    fireEvent.click(pair)
    await waitFor(() => expect(pair.getAttribute("aria-busy")).toBe("true"))
    expect(screen.queryByText(notice)).toBeNull()
    // Pairing goes on in the popup, which frees the prompt at once.
    await act(async () => handOver({ completed: false }))
    expect(pair.getAttribute("aria-busy")).toBeNull()
    expect(screen.queryByText(notice)).toBeNull()

    fireEvent.click(pair)
    await screen.findByText(notice)
  })

  it("marks the master password the vault refused until it is changed", async () => {
    const state = promptStateOf({
      mode: "locked",
      lockedVaults: [LOCKED_BITWARDEN],
    })
    overlay.answer = (type) => {
      if (type === "prompt.state") return state
      if (type === "prompt.unlockAndSave")
        throw new VaultError("Wrong", "bitwarden.wrongPassword")
      return null
    }
    render(<App />)
    const master = await screen.findByLabelText("Master password")
    fireEvent.change(master, { target: { value: "wrong secret" } })
    expect(master.getAttribute("aria-invalid")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Unlock and save" }))

    await screen.findByText("The master password is not correct.")
    expect(master.getAttribute("aria-invalid")).toBe("true")
    fireEvent.change(master, { target: { value: "wrong secret!" } })
    expect(master.getAttribute("aria-invalid")).toBeNull()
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
