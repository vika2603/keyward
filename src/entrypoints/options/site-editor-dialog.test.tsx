// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { defaultSettings } from "@/lib/settings"
import { RuleDialog } from "./rule-dialog"
import { SiteDialog } from "./site-dialog"

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async () => null,
}))

beforeEach(() => {
  // The browser favicon cache is unavailable in this DOM test.
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No favicons"))
})

afterEach(() => {
  cleanup()
  fakeBrowser.reset()
  vi.restoreAllMocks()
})

it("keeps the site editor's focus and submits typed sites through the shared form", async () => {
  const onSave = vi.fn()
  const onClose = vi.fn()
  render(
    <SiteDialog
      editing={{ entry: null, sites: [] }}
      settings={defaultSettings}
      vaults={[]}
      vaultNames={new Map()}
      onClose={onClose}
      saving={false}
      onSave={onSave}
    />,
  )
  const site = await screen.findByRole("textbox", { name: "Websites" })
  await waitFor(() => expect(document.activeElement).toBe(site))
  const submit = screen.getByRole("button", { name: /^Add$/ })
  expect(submit.hasAttribute("disabled")).toBe(true)
  fireEvent.change(site, { target: { value: "example.com" } })
  fireEvent.click(submit)
  expect(onSave).toHaveBeenCalledWith(null, [
    { site: "example.com", rules: [], behavior: {} },
  ])
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  expect(onClose).toHaveBeenCalledOnce()
})

it("keeps the rule editor's required-name validation and allows a rule with no sites", async () => {
  const onSave = vi.fn()
  render(
    <RuleDialog
      editing={{ rule: null }}
      settings={defaultSettings}
      vaults={[]}
      vaultNames={new Map()}
      onClose={() => {}}
      saving={false}
      onSave={onSave}
    />,
  )
  const name = await screen.findByRole("textbox", { name: "Name" })
  await waitFor(() => expect(document.activeElement).toBe(name))
  const submit = screen.getByRole("button", { name: /^Add$/ })
  expect(submit.hasAttribute("disabled")).toBe(false)
  fireEvent.click(submit)
  expect(await screen.findByText("Enter a name.")).toBeTruthy()
  expect(onSave).not.toHaveBeenCalled()
  fireEvent.change(name, { target: { value: " Work " } })
  fireEvent.click(submit)
  expect(onSave).toHaveBeenCalledWith(
    { id: expect.any(String), name: "Work", behavior: {} },
    [],
  )
})
