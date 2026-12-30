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
import { fakeBrowser } from "wxt/testing/fake-browser"
import { VAULTS_CHANGED_KEY } from "@/background/api"
import { Toaster } from "@/components/ui/toast"
import { RequestError } from "@/lib/messaging"
import { SignIn } from "./onboard-page"

/** How the background answers a sign-in, how often it was asked, and what Passwords keeps. */
const background = vi.hoisted(() => ({
  signIn: (): Promise<unknown> => new Promise(() => {}),
  signIns: 0,
  passwordsAccounts: async (
    _server: string,
  ): Promise<{ loginId: string; email: string; host: string }[]> => [],
  fromPasswords: vi.fn((_payload: unknown): Promise<unknown> => {
    return new Promise(() => {})
  }),
  /** How Passwords stands for a server: it lists accounts, waits for a pairing, or is not to be used. */
  availability: async (_server: string): Promise<"ready" | "locked" | "off"> =>
    "ready",
  pairInPopup: vi.fn(async () => null),
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string, payload: unknown) => {
    if (type === "bitwarden.accounts") return []
    if (type === "bitwarden.passwordsLogins")
      return background.passwordsAccounts(
        (payload as { server: string }).server,
      )
    if (type === "bitwarden.passwordsAvailability")
      return background.availability((payload as { server: string }).server)
    if (type === "apple.pairInPopup") return background.pairInPopup()
    if (type === "bitwarden.signInFromPasswords")
      return background.fromPasswords(payload)
    if (type !== "bitwarden.signIn") return null
    background.signIns += 1
    return background.signIn()
  },
}))

/** Renders the form, types an account into it, and returns its fields. */
async function signInForm() {
  render(
    <Toaster>
      <SignIn onSignedIn={() => {}} />
    </Toaster>,
  )
  const email = await screen.findByLabelText("Email")
  const password = screen.getByLabelText("Master password")
  fireEvent.change(email, { target: { value: "alice@example.com" } })
  fireEvent.change(password, { target: { value: "correct horse" } })
  const form = email.closest("form")
  if (!form) throw new Error("The email field is outside the form")
  email.focus()
  return { email, password, form }
}

beforeEach(() => {
  fakeBrowser.reset()
  background.signIns = 0
  background.passwordsAccounts = async () => []
  background.fromPasswords.mockClear()
  background.availability = async () => "ready"
  background.pairInPopup.mockClear()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("Bitwarden sign-in form", () => {
  it("selects the master password to type again after a failed sign-in", async () => {
    background.signIn = async () => {
      throw new RequestError("Wrong master password", "bitwarden.signInFailed")
    }
    const { password, form } = await signInForm()

    fireEvent.submit(form)

    await waitFor(() => expect(document.activeElement).toBe(password))
  })

  it("signs in once from a fast double submit and leaves the focus where it is", async () => {
    background.signIn = () => new Promise(() => {})
    const { email, form } = await signInForm()

    // Both submits land before the form renders again, as a fast double press can.
    await act(async () => {
      fireEvent.submit(form)
      fireEvent.submit(form)
    })

    expect(background.signIns).toBe(1)
    expect(document.activeElement).toBe(email)
  })

  it("keeps the focus on Sign in while the sign-in runs", async () => {
    background.signIn = () => new Promise(() => {})
    const { form } = await signInForm()
    const submit = screen.getByRole("button", { name: "Sign in" })
    const passkey = screen.getByRole("button", {
      name: "Sign in with a passkey",
    })

    // A click on the button moves the focus to it, which a submitted form does not.
    submit.focus()
    fireEvent.submit(form)

    await waitFor(() => expect(submit.getAttribute("aria-busy")).toBe("true"))
    expect(submit.matches(":disabled")).toBe(false)
    expect(document.activeElement).toBe(submit)
    expect(passkey.matches(":disabled")).toBe(true)
  })
})

describe("signing in to Bitwarden with Passwords", () => {
  const kept = (...emails: string[]) =>
    emails.map((email) => ({
      loginId: `id-${email}`,
      email,
      host: "vault.bitwarden.com",
    }))
  const renderForm = async () => {
    render(
      <Toaster>
        <SignIn onSignedIn={() => {}} />
      </Toaster>,
    )
    return screen.findByLabelText<HTMLInputElement>("Email")
  }
  const button = () =>
    screen.queryByRole<HTMLButtonElement>("button", {
      name: "Sign in with Passwords",
    })

  it("offers nothing while Passwords keeps no account for the server", async () => {
    await renderForm()
    expect(button()).toBeNull()
  })

  it("opens the form without Passwords when its helper is slow to answer", async () => {
    background.passwordsAccounts = () => new Promise(() => {})
    await renderForm()
    expect(button()).toBeNull()
  })

  it("signs in with the only account on one press, and again after a dismissed prompt", async () => {
    background.passwordsAccounts = async () => kept("alice@example.com")
    const email = await renderForm()
    const now = vi.spyOn(Date, "now").mockReturnValue(10_000)

    // Complete from the start, so that nothing moves as the accounts arrive.
    const passwords = button()
    if (!passwords) throw new Error("The form shows without the button")
    fireEvent.click(passwords)
    await waitFor(() => expect(email.value).toBe("alice@example.com"))
    expect(background.fromPasswords.mock.calls).toEqual([
      [{ server: "", loginId: "id-alice@example.com" }],
    ])
    expect(passwords.getAttribute("aria-busy")).toBe("true")

    // macOS does not tell of a dismissed prompt: the button and the form stay in use.
    expect(passwords.disabled).toBe(false)
    expect(
      screen.getByLabelText<HTMLInputElement>("Master password").readOnly,
    ).toBe(false)
    now.mockReturnValue(12_000)
    fireEvent.click(passwords)
    expect(background.fromPasswords).toHaveBeenCalledTimes(2)
  })

  describe("while Passwords waits for a pairing", () => {
    /** Renders the form with Passwords unpaired and presses its button, which opens the pairing. */
    const pressUnpaired = async () => {
      background.availability = async () => "locked"
      await renderForm()
      const passwords = button()
      if (!passwords) throw new Error("The form shows without the button")
      fireEvent.click(passwords)
      await waitFor(() => expect(background.pairInPopup).toHaveBeenCalledOnce())
    }
    /** Passwords as the pairing leaves it, keeping these accounts, with the change announced. */
    const pair = async (...emails: string[]) => {
      background.availability = async () => "ready"
      background.passwordsAccounts = async () => kept(...emails)
      await act(async () => {
        await fakeBrowser.storage.local.set({ [VAULTS_CHANGED_KEY]: 1 })
      })
    }

    it("pairs it in the popup and signs in with the one account it then lists", async () => {
      await pressUnpaired()
      expect(background.fromPasswords).not.toHaveBeenCalled()

      await pair("alice@example.com")

      await waitFor(() =>
        expect(background.fromPasswords.mock.calls).toEqual([
          [{ server: "", loginId: "id-alice@example.com" }],
        ]),
      )
    })

    it("opens the list once paired when it keeps several accounts", async () => {
      await pressUnpaired()
      await pair("alice@example.com", "bob@example.com")

      const listed = await screen.findAllByRole("menuitem")
      expect(listed.map((item) => item.textContent)).toEqual([
        "alice@example.com",
        "bob@example.com",
      ])
      expect(background.fromPasswords).not.toHaveBeenCalled()
    })

    it("identifies choices sharing an email by service and submits only the selected ID", async () => {
      await pressUnpaired()
      background.availability = async () => "ready"
      background.passwordsAccounts = async () =>
        ["Mail", "Vault"].map((title) => ({
          email: "demo@example.com",
          title,
          loginId: `id-${title}`,
          host: "vault.bitwarden.com",
        }))
      await act(async () => {
        await fakeBrowser.storage.local.set({ [VAULTS_CHANGED_KEY]: 1 })
      })
      const items = await screen.findAllByRole("menuitem")
      expect(items.map((item) => item.textContent)).toEqual([
        "Mail · demo@example.com",
        "Vault · demo@example.com",
      ])
      expect(background.fromPasswords).not.toHaveBeenCalled()
      fireEvent.click(
        screen.getByRole("menuitem", { name: "Vault · demo@example.com" }),
      )
      expect(background.fromPasswords).toHaveBeenCalledWith({
        server: "",
        loginId: "id-Vault",
      })
    })

    it("says once paired that it keeps no account for the server, and offers it no longer", async () => {
      await pressUnpaired()
      await pair()

      await screen.findByText("Passwords keeps no account for bitwarden.com.")
      await waitFor(() => expect(button()).toBeNull())
      expect(background.fromPasswords).not.toHaveBeenCalled()
    })

    it("signs in no more by itself after the popup was left without a pairing", async () => {
      await pressUnpaired()
      // The popup gives the focus back as it closes.
      await act(async () => {
        fireEvent.focus(window)
      })

      // Paired later for something else, as from the popup's own list.
      await pair("alice@example.com")
      await waitFor(() => expect(button()?.title).toBe("alice@example.com"))
      expect(background.fromPasswords).not.toHaveBeenCalled()
    })

    it("signs in no more by itself once the pairing took too long", async () => {
      const now = vi.spyOn(Date, "now").mockReturnValue(10_000)
      await pressUnpaired()

      now.mockReturnValue(10_000 + 6 * 60_000)
      await pair("alice@example.com")
      await waitFor(() => expect(button()?.title).toBe("alice@example.com"))
      expect(background.fromPasswords).not.toHaveBeenCalled()
    })

    it("waits while the page is out of sight, and goes on when it shows again", async () => {
      await pressUnpaired()
      const visibility = vi
        .spyOn(document, "visibilityState", "get")
        .mockReturnValue("hidden")

      await pair("alice@example.com")
      await waitFor(() => expect(button()?.title).toBe("alice@example.com"))
      expect(background.fromPasswords).not.toHaveBeenCalled()

      visibility.mockReturnValue("visible")
      await act(async () => {
        fireEvent.focus(window)
      })
      await waitFor(() =>
        expect(background.fromPasswords).toHaveBeenCalledOnce(),
      )
    })

    it("keeps the button for a server just set up, before Passwords answers for it", async () => {
      const studio = "https://vault.studio.example"
      background.availability = (server) =>
        server === studio ? new Promise(() => {}) : Promise.resolve("locked")
      await renderForm()

      fireEvent.click(screen.getByRole("button", { name: "Self-hosted" }))
      fireEvent.change(await screen.findByLabelText("Server URL"), {
        target: { value: studio },
      })
      fireEvent.click(screen.getByRole("button", { name: "Save" }))
      await screen.findByRole("button", {
        name: "Server: vault.studio.example",
      })

      expect(button()).not.toBeNull()
    })
  })

  it("offers Passwords once it was switched on elsewhere and the page shows again", async () => {
    background.availability = async () => "off"
    await renderForm()
    expect(button()).toBeNull()

    // Neither the setup nor the switch is announced to an open page.
    background.availability = async () => "locked"
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"))
    })

    await waitFor(() => expect(button()).not.toBeNull())
  })

  it("offers the accounts Passwords lists when the background cannot say how it stands", async () => {
    background.availability = async () => {
      throw new RequestError("Unsupported request", "unsupported")
    }
    background.passwordsAccounts = async () => kept("alice@example.com")
    await renderForm()

    expect(button()?.title).toBe("alice@example.com")
  })

  it("drops down the accounts of the chosen server under a field, and signs in with the one chosen", async () => {
    const studio = "https://vault.studio.example"
    background.passwordsAccounts = async (server) => {
      if (server === "") return kept("alice@example.com")
      return server === studio
        ? kept("team@example.com", "family@example.com")
        : []
    }
    const email = await renderForm()
    const password = screen.getByLabelText<HTMLInputElement>("Master password")
    const listed = () =>
      screen.queryAllByRole("option").map((option) => option.textContent)

    fireEvent.mouseDown(password)
    await waitFor(() => expect(listed()).toEqual(["alice@example.com"]))
    fireEvent.keyDown(password, { key: "Escape" })
    await waitFor(() => expect(listed()).toEqual([]))

    fireEvent.click(screen.getByRole("button", { name: "Self-hosted" }))
    fireEvent.change(await screen.findByLabelText("Server URL"), {
      target: { value: studio },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await screen.findByRole("button", { name: "Server: vault.studio.example" })

    fireEvent.mouseDown(password)
    await waitFor(() =>
      expect(listed()).toEqual(["team@example.com", "family@example.com"]),
    )
    fireEvent.change(password, { target: { value: "typed" } })
    await waitFor(() => expect(listed()).toEqual([]))
    fireEvent.change(password, { target: { value: "" } })

    fireEvent.mouseDown(email)
    fireEvent.change(email, { target: { value: "team" } })
    await waitFor(() => expect(listed()).toEqual(["team@example.com"]))
    fireEvent.keyDown(email, { key: "Escape" })
    fireEvent.keyDown(email, { key: "Escape" })
    expect(email.value).toBe("team")

    fireEvent.keyDown(email, { key: "ArrowDown" })
    fireEvent.click(await screen.findByRole("option"))
    await waitFor(() => expect(email.value).toBe("team@example.com"))
    expect(background.fromPasswords.mock.calls).toEqual([
      [{ server: studio, endpoints: {}, loginId: "id-team@example.com" }],
    ])
    expect(password.value).toBe("")
  })

  it("offers to set up a self-hosted server beside the server menu until one is known", async () => {
    await renderForm()
    fireEvent.click(screen.getByRole("button", { name: "Self-hosted" }))
    fireEvent.change(await screen.findByLabelText("Server URL"), {
      target: { value: "vault.studio.example" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await screen.findByRole("button", { name: "Server: vault.studio.example" })
    expect(screen.queryByRole("button", { name: "Self-hosted" })).toBeNull()
  })

  it("lets the user type the password when the one kept is refused", async () => {
    background.passwordsAccounts = async () => kept("alice@example.com")
    background.fromPasswords.mockRejectedValueOnce(
      new RequestError("Wrong master password", "bitwarden.signInFailed"),
    )
    await renderForm()
    const passwords = button()
    if (!passwords) throw new Error("The form shows without the button")
    fireEvent.click(passwords)
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByLabelText("Master password"),
      ),
    )
    await waitFor(() => expect(passwords.getAttribute("aria-busy")).toBeNull())
  })
})
