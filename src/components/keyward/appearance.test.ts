// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { currentLanguage, setLanguage } from "@/lib/i18n"
import { defaultSettings, settingsItem } from "@/lib/settings"
import { THEME_HINT_KEY, useAppearance } from "./appearance"

const initialLanguage = currentLanguage()
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setLanguage(initialLanguage)
  localStorage.removeItem(THEME_HINT_KEY)
})

it("keeps the newest language, theme and density across a delayed first read", async () => {
  const first = Promise.withResolvers<typeof defaultSettings>()
  const read = vi
    .spyOn(settingsItem, "getValue")
    .mockReturnValueOnce(first.promise)
  const { result } = renderHook(useAppearance)
  expect(result.current.language).toBeNull()
  await act(async () => {
    await settingsItem.setValue({
      ...defaultSettings,
      language: "zh-CN",
      theme: "dark",
      density: "compact",
    })
  })
  await waitFor(() => expect(result.current.language).toBe("zh-CN"))
  await act(async () => first.resolve(defaultSettings))
  expect(read).toHaveBeenCalledTimes(1)
  expect(result.current).toEqual({
    language: "zh-CN",
    theme: "dark",
    density: "compact",
  })
  expect(document.documentElement.lang).toBe("zh-CN")
  expect(document.documentElement.style.colorScheme).toBe("dark")
})

it("keeps the synchronous theme hint in step with settings", async () => {
  vi.spyOn(settingsItem, "getValue").mockResolvedValue({
    ...defaultSettings,
    theme: "dark",
  })
  const { result } = renderHook(useAppearance)

  await waitFor(() => expect(result.current.theme).toBe("dark"))
  expect(localStorage.getItem(THEME_HINT_KEY)).toBe("dark")

  await act(async () => {
    await settingsItem.setValue({ ...defaultSettings, theme: "light" })
  })
  await waitFor(() => expect(result.current.theme).toBe("light"))
  expect(localStorage.getItem(THEME_HINT_KEY)).toBe("light")
})
