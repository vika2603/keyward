// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  defaultGeneratorOptions,
  type GeneratorOptions,
  generatorOptionsItem,
} from "@/lib/generator"
import { getSettings, updateSettings } from "@/lib/settings"
import { GeneralPage } from "./general-page"
import { useDefaultPassword } from "./use-site-preview"

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async () => [{ vaultId: "bitwarden:work", label: "Work" }],
}))

beforeEach(() => {
  fakeBrowser.reset()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it("keeps both sources when two vaults are checked before storage replies", async () => {
  await updateSettings({ appleEnabled: true, takeOverSaving: false })
  render(<GeneralPage />)
  const trigger = await screen.findByRole("button", {
    name: "Show items from: All",
  })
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
