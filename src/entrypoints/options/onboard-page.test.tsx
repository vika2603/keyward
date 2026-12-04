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

/** How the background answers a sign-in, and how often it was asked. */
const background = vi.hoisted(() => ({
  signIn: (): Promise<unknown> => new Promise(() => {}),
  signIns: 0,
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string) => {
    if (type === "bitwarden.accounts") return []
    if (type === "bitwarden.pendingSignIn") return null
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
  const email = screen.getByLabelText("Email")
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
