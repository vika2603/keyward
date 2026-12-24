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
import { Toaster } from "@/components/ui/toast"
import { RequestError } from "@/lib/messaging"
import { SignIn } from "./onboard-page"

/** How the background answers a sign-in, how often it was asked, and what Passwords keeps. */
const background = vi.hoisted(() => ({
  signIn: (): Promise<unknown> => new Promise(() => {}),
  signIns: 0,
  passwordsAccounts: async (): Promise<
    { loginId: string; email: string; host: string }[]
  > => [],
  fromPasswords: vi.fn((_payload: unknown): Promise<unknown> => {
    return new Promise(() => {})
  }),
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string, payload: unknown) => {
    if (type === "bitwarden.accounts") return []
    if (type === "bitwarden.passwordsLogins")
      return background.passwordsAccounts()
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
})
afterEach(cleanup)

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
