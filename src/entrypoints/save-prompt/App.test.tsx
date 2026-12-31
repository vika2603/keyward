// @vitest-environment happy-dom

import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { PromptState } from "@/background/api"
import { Announcer } from "@/components/keyward/announcer"
import {
  changeValue,
  findButton,
  getButton,
  render,
} from "@/components/keyward/test-support"
import {
  bitwardenAccount,
  passwordsAccount,
} from "@/lib/providers/test-support"
import { VaultError } from "@/lib/providers/types"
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

const LOCKED_BITWARDEN = bitwardenAccount("bw", "user@example.com", "locked")
const PASSWORDS = passwordsAccount()
const WORK = bitwardenAccount("work", "work@example.com")
const HOME = bitwardenAccount("home", "home@example.com")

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

describe("save prompt", () => {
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
    await screen.findByRole("dialog", { name: "Save this login?" })
    const username = await screen.findByLabelText("Username")
    overlay.focus()
    expect(document.activeElement).toBe(username)
    fireEvent.click(await screen.findByText("Passwords"))
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("checkbox")
          .map((box) => box.getAttribute("aria-checked")),
      ).toEqual(["false", "true"]),
    )
    changeValue(username, "edited@example.com")
    expect(screen.queryByLabelText("Name")).toBeNull()
    const more = getButton("More options")
    fireEvent.click(more)
    changeValue(await screen.findByLabelText("Name"), "Work login")
    // What was typed counts after the section is folded again.
    fireEvent.click(more)
    await waitFor(() => expect(screen.queryByLabelText("Name")).toBeNull())
    fireEvent.click(getButton("Save"))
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
    const save = getButton("Save")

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
    changeValue(await screen.findByLabelText("Username"), "edited@example.com")
    fireEvent.click(getButton("Save"))

    await screen.findByText("Something went wrong.")
    await waitFor(() =>
      expect(screen.queryByText("work@example.com")).toBeNull(),
    )
    expect(screen.getByLabelText("Username")).toHaveProperty(
      "value",
      "edited@example.com",
    )
    fireEvent.click(getButton("Save"))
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
    const unlock = getButton("Unlock and save")
    expect(unlock.getAttribute("aria-busy")).toBeNull()
    changeValue(master, "master secret")
    fireEvent.click(unlock)
    await waitFor(() => expect(unlock.getAttribute("aria-busy")).toBe("true"))
    expect(master).toHaveProperty("readOnly", true)
  })

  it("waits for a pending Mac confirmation and releases the prompt during pairing", async () => {
    const pending = Promise.withResolvers<{ completed: boolean }>()
    showPrompt({
      mode: "locked",
      lockedVaults: [{ ...PASSWORDS, status: "locked" }],
      defaultTarget: "apple",
    })
    const pair = await findButton("Pair and save")
    const answer = overlay.answer
    overlay.answer = (type, payload) =>
      type === "prompt.unlockAndSave" ? pending.promise : answer(type, payload)
    const notice = "Confirm saving in the window on your Mac."
    fireEvent.click(pair)
    await waitFor(() => expect(pair.getAttribute("aria-busy")).toBe("true"))
    expect(screen.queryByText(notice)).toBeNull()
    await act(async () => pending.resolve({ completed: false }))
    expect(pair.getAttribute("aria-busy")).toBeNull()
    expect(screen.queryByText(notice)).toBeNull()
    overlay.answer = () => new Promise(() => {})
    fireEvent.click(pair)
    await screen.findByText(notice)
    expect(requested("prompt.unlockAndSave")).toHaveLength(2)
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
    changeValue(master, "wrong secret")
    expect(master.getAttribute("aria-invalid")).toBeNull()

    fireEvent.click(getButton("Unlock and save"))

    await screen.findByText("The master password is not correct.")
    expect(master.getAttribute("aria-invalid")).toBe("true")
    changeValue(master, "wrong secret!")
    expect(master.getAttribute("aria-invalid")).toBeNull()
  })

  it("unlocks the chosen Bitwarden vault with its master password and saves", async () => {
    showPrompt({ mode: "locked", lockedVaults: [LOCKED_BITWARDEN] })
    const master = await screen.findByLabelText("Master password")
    const unlock = getButton("Unlock and save")
    expect(unlock).toHaveProperty("disabled", true)
    changeValue(master, "master secret")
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
