// @vitest-environment happy-dom

import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { beforeEach, expect, it, onTestFinished, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  findButton,
  mockBackground,
  queryButton,
  render,
  renderHook,
  renderWithToasts,
} from "@/components/keyward/test-support"
import {
  defaultGeneratorOptions,
  type GeneratorOptions,
  generatorOptionsItem,
} from "@/lib/generator"
import { getSettings, settingsItem, updateSettings } from "@/lib/settings"
import { GeneralPage } from "./general-page"
import { useDefaultPassword } from "./use-site-preview"

mockBackground(async () => [{ vaultId: "bitwarden:work", label: "Work" }])

beforeEach(() => {
  fakeBrowser.reset()
  vi.spyOn(fakeBrowser.sidePanel, "getPanelBehavior").mockImplementation(
    async () => ({ openPanelOnActionClick: false }),
  )
})

it("shows a pending switch immediately and rolls it back when storage refuses the write", async () => {
  await updateSettings({ askSave: true, takeOverSaving: false })
  renderWithToasts(<GeneralPage />)
  const toggle = await screen.findByRole("switch", {
    name: "Ask to save new logins",
  })
  const write = Promise.withResolvers<void>()
  const save = vi
    .spyOn(settingsItem, "setValue")
    .mockReturnValueOnce(write.promise)
  fireEvent.click(toggle)
  expect(toggle.getAttribute("aria-busy")).toBe("true")
  expect(toggle.getAttribute("aria-checked")).toBe("true")
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ askSave: false }),
    ),
  )
  await act(async () => write.reject(new Error("Storage refused")))
  await waitFor(() => expect(toggle.hasAttribute("aria-busy")).toBe(false))
  expect(toggle.getAttribute("aria-checked")).toBe("true")
  expect((await getSettings()).askSave).toBe(true)
})

it("keeps both sources when two vaults are checked before storage replies", async () => {
  await updateSettings({ appleEnabled: true, takeOverSaving: false })
  render(<GeneralPage />)
  const trigger = await findButton("Show items from: All")
  fireEvent.keyDown(trigger, { key: "ArrowDown" })
  const passwords = await screen.findByRole("menuitemcheckbox", {
    name: "Passwords",
  })
  const bitwarden = await screen.findByRole("menuitemcheckbox", {
    name: "Bitwarden",
  })
  fireEvent.click(passwords)
  fireEvent.click(bitwarden)
  await waitFor(async () =>
    expect((await getSettings()).defaultVaults).toEqual(["apple", "bitwarden"]),
  )
})

it("keeps a newer password profile when the initial read finishes late", async () => {
  const old = Promise.withResolvers<Partial<GeneratorOptions>>()
  vi.spyOn(generatorOptionsItem, "getValue").mockReturnValueOnce(old.promise)
  const { result } = renderHook(() => useDefaultPassword())
  await act(async () => {
    await generatorOptionsItem.setValue({ length: 31, symbolSet: " " })
  })
  await waitFor(() => expect(result.current?.length).toBe(31))
  await act(async () => old.resolve({ length: 128 }))
  expect(result.current).toEqual({ ...defaultGeneratorOptions, length: 31 })
})

it("hides the edge button option when toolbar panels work but opening from a page is unsupported", async () => {
  await updateSettings({ takeOverSaving: false })
  vi.spyOn(fakeBrowser.sidePanel, "getPanelBehavior").mockImplementation(
    async () => ({ openPanelOnActionClick: true }),
  )
  const original = browser.sidePanel.open
  Object.defineProperty(browser.sidePanel, "open", {
    value: undefined,
    configurable: true,
  })
  onTestFinished(() => {
    Object.defineProperty(browser.sidePanel, "open", {
      value: original,
      configurable: true,
      writable: true,
    })
  })
  render(<GeneralPage />)
  await screen.findByRole("button", { name: "Side panel", pressed: true })
  expect(
    screen.queryByRole("switch", { name: /side panel button/i }),
  ).toBeNull()
})

it.each(["missing", "partial", "rejected"])(
  "omits the side panel choice when browser support is %s",
  async (support) => {
    await updateSettings({ takeOverSaving: false })
    if (support === "rejected") {
      vi.spyOn(fakeBrowser.sidePanel, "getPanelBehavior").mockImplementation(
        async () => {
          throw new Error("Unavailable")
        },
      )
    } else {
      const original = Object.getOwnPropertyDescriptor(fakeBrowser, "sidePanel")
      Object.defineProperty(fakeBrowser, "sidePanel", {
        configurable: true,
        value:
          support === "partial"
            ? { getPanelBehavior: async () => ({}) }
            : undefined,
      })
      onTestFinished(() => {
        if (original) Object.defineProperty(fakeBrowser, "sidePanel", original)
      })
    }
    render(<GeneralPage />)
    await screen.findByText("List density")
    expect(screen.queryByText("Toolbar icon opens")).toBeNull()
    expect(queryButton("Side panel")).toBeNull()
  },
)
