// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { useState } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { callBackground } from "@/background/api"
import { generateForHost } from "@/lib/password-profile"
import { EditablePasswordField } from "./editable-password-field"

vi.mock("@/background/api", () => ({ callBackground: vi.fn() }))
vi.mock("@/lib/password-profile", () => ({ generateForHost: vi.fn() }))

function PasswordForm({ readOnly = false }: { readOnly?: boolean }) {
  const [password, setPassword] = useState("")
  const [shown, setShown] = useState(false)
  return (
    <EditablePasswordField
      id="password"
      label="Password"
      value={password}
      onChange={setPassword}
      shown={shown}
      onShownChange={setShown}
      getHost={() => "example.com"}
      historySite="https://example.com/login"
      userInputs={["alice", "example.com"]}
      readOnly={readOnly}
      required
    />
  )
}

beforeEach(() => {
  vi.mocked(generateForHost).mockResolvedValue("generated-password")
  vi.mocked(callBackground).mockRejectedValue(new Error("History unavailable"))
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it("uses the parsed host for generation, reveals the password and keeps the original site in history", async () => {
  render(<PasswordForm />)
  const password = screen.getByLabelText("Password")
  expect(password.getAttribute("type")).toBe("password")
  fireEvent.click(screen.getByRole("button", { name: "Generate password" }))

  await waitFor(() => {
    expect(screen.getByDisplayValue("generated-password")).toBe(password)
    expect(password.getAttribute("type")).toBe("text")
  })
  expect(generateForHost).toHaveBeenCalledWith("example.com")
  expect(callBackground).toHaveBeenCalledWith("generator.record", {
    password: "generated-password",
    site: "https://example.com/login",
  })
  expect(password.hasAttribute("required")).toBe(true)
  fireEvent.click(screen.getByRole("button", { name: "Hide password" }))
  expect(password.getAttribute("type")).toBe("password")
})

it("keeps a saving field focusable and prevents generating another password", () => {
  render(<PasswordForm readOnly />)
  const password = screen.getByLabelText("Password")
  password.focus()
  expect(document.activeElement).toBe(password)
  expect(password.hasAttribute("readonly")).toBe(true)
  expect(password.hasAttribute("disabled")).toBe(false)
  const generate = screen.getByRole("button", { name: "Generate password" })
  expect(generate.hasAttribute("disabled")).toBe(true)
  fireEvent.click(generate)
  expect(generateForHost).not.toHaveBeenCalled()
})
