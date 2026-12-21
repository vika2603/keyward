// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { Toaster } from "@/components/ui/toast"
import { defaultGeneratorOptions, getGeneratorOptions } from "@/lib/generator"
import { getSettings, settingsFile } from "@/lib/settings"
import { SettingsTools } from "./settings-tools"

beforeEach(() => {
  fakeBrowser.reset()
  // The fake browser has no shortcuts to list.
  vi.spyOn(fakeBrowser.commands, "getAll").mockImplementation(
    (async () => []) as never,
  )
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it("refreshes assigned shortcuts on returning from the browser shortcut editor", async () => {
  let shortcut = "Ctrl+Shift+J"
  vi.mocked(fakeBrowser.commands.getAll).mockImplementation((async () => [
    { name: "fill-first", shortcut },
  ]) as never)
  render(<SettingsTools />)
  expect(fakeBrowser.commands.getAll).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Keyboard shortcuts" }))
  await screen.findByText("J")
  shortcut = "Ctrl+Shift+K"
  fireEvent.focus(window)
  await screen.findByText("K")
  expect(screen.queryByText("J")).toBeNull()
})

describe("importing settings", () => {
  it("replaces the settings only once the dialog is confirmed", async () => {
    const exported = settingsFile(
      await getSettings(),
      {
        ...defaultGeneratorOptions,
        length: 31,
      },
      [
        {
          origin: "https://example.com",
          key: JSON.stringify(["text", "user", "", "", ""]),
          role: "username",
        },
      ],
    )
    const file = new File(
      [
        JSON.stringify({
          ...exported,
          settings: { ...exported.settings, autoSubmit: true },
        }),
      ],
      "keyward-settings.json",
      { type: "application/json" },
    )
    const { container } = render(
      <Toaster>
        <SettingsTools />
      </Toaster>,
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Back up and restore settings" }),
    )
    await screen.findByRole("button", { name: "Choose file" })
    const input =
      container.querySelector<HTMLInputElement>('input[type="file"]')
    if (!input) throw new Error("No file input")

    fireEvent.change(input, { target: { files: [file] } })

    const question = await screen.findByRole("alertdialog", {
      name: "Import settings from keyward-settings.json?",
    })
    expect(question.textContent).toContain("field corrections")
    expect((await getSettings()).autoSubmit).toBe(false)
    expect(await getGeneratorOptions()).toEqual(defaultGeneratorOptions)

    fireEvent.click(within(question).getByRole("button", { name: "Import" }))

    await waitFor(async () =>
      expect((await getSettings()).autoSubmit).toBe(true),
    )
    expect((await getGeneratorOptions()).length).toBe(31)
    expect(await screen.findByText("Imported.")).toBeTruthy()
  })
})
