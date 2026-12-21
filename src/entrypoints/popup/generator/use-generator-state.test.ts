// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { defaultGeneratorOptions, getGeneratorOptions } from "@/lib/generator"
import { getSettings, updateSettings } from "@/lib/settings"
import { useGeneratorState } from "./use-generator-state"

/** What the generator asks the background. */
const background = vi.hoisted(() => ({
  requests: [] as string[],
  host: null as string | null,
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string) => {
    background.requests.push(type)
    if (type === "generator.host") return background.host
    if (type === "generator.forwardedEmail")
      return { alias: "alias@example.test" }
    return null
  },
}))

beforeEach(() => {
  fakeBrowser.reset()
  background.requests = []
  background.host = null
})
afterEach(cleanup)

describe("generator state", () => {
  it("does not turn a standalone preview into the default on GitHub", async () => {
    const standalone = renderHook(() => useGeneratorState())
    await waitFor(() =>
      expect(standalone.result.current?.value).toHaveLength(20),
    )
    act(() => standalone.result.current?.updatePasswordOptions({ length: 128 }))
    expect(standalone.result.current?.value).toHaveLength(128)
    standalone.unmount()

    background.host = "github.com"
    const github = renderHook(() => useGeneratorState())
    await waitFor(() => expect(github.result.current?.value).toBeTruthy())
    expect(github.result.current?.passwordOptions.length).toBe(20)
    expect(github.result.current?.value).toHaveLength(20)
    expect(await getGeneratorOptions()).toEqual(defaultGeneratorOptions)
  })

  it("opens with the inherited rule and saves only this host without changing its other settings", async () => {
    background.host = "id.github.com"
    const generator = { ...defaultGeneratorOptions, length: 10, symbols: false }
    await updateSettings({
      rules: [{ id: "short", name: "Password rule", behavior: { generator } }],
      sites: [
        { site: "github.com", rules: ["short"], behavior: {} },
        { site: "id.github.com", rules: [], behavior: { askSave: false } },
      ],
    })
    const view = renderHook(() => useGeneratorState())
    await waitFor(() =>
      expect(view.result.current?.value).toMatch(/^[A-Za-z0-9]{10}$/),
    )
    expect(view.result.current?.profile.source?.rule).toBe("Password rule")
    act(() => view.result.current?.updatePasswordOptions({ length: 16 }))
    expect(view.result.current?.value).toHaveLength(16)
    const preview = view.result.current?.value
    await act(async () => {
      await view.result.current?.profile.save("site")
    })
    const settings = await getSettings()
    expect(settings.sites[1]?.behavior).toEqual({
      askSave: false,
      generator: { ...generator, length: 16 },
    })
    expect(settings.rules[0]?.behavior.generator).toEqual(generator)
    expect(await getGeneratorOptions()).toEqual(defaultGeneratorOptions)
    expect(view.result.current?.value).toBe(preview)
    view.unmount()
    const reopened = renderHook(() => useGeneratorState())
    await waitFor(() => expect(reopened.result.current?.value).toBe(preview))
    await act(async () => {
      await reopened.result.current?.profile.save("inherit")
    })
    await waitFor(() => expect(reopened.result.current?.value).toHaveLength(10))
    expect((await getSettings()).sites[1]?.behavior).toEqual({ askSave: false })
    expect(reopened.result.current?.profile.source?.rule).toBe("Password rule")
    reopened.unmount()
    background.host = "github.com"
    const parent = renderHook(() => useGeneratorState())
    await waitFor(() =>
      expect(parent.result.current?.value).toMatch(/^[A-Za-z0-9]{10}$/),
    )
  })

  it("blocks empty symbol sets until corrected and restores built-in limits after removing the only override", async () => {
    background.host = "passport.baidu.com"
    const view = renderHook(() => useGeneratorState())
    await waitFor(() => expect(view.result.current?.value).toHaveLength(14))
    act(() =>
      view.result.current?.updatePasswordOptions({
        symbolSet: "  ",
        length: 22,
      }),
    )
    expect(view.result.current?.value).toBeNull()
    await act(async () => {
      await view.result.current?.profile.save("site")
    })
    expect((await getSettings()).sites).toEqual([])
    act(() => view.result.current?.updatePasswordOptions({ symbolSet: "!" }))
    await act(async () => {
      await view.result.current?.profile.save("site")
    })
    expect(view.result.current?.value).toHaveLength(22)
    await act(async () => {
      await view.result.current?.profile.save("inherit")
    })
    expect(view.result.current?.value).toHaveLength(14)
    expect((await getSettings()).sites).toEqual([])
  })

  it("shows the built-in length and starts site edits at that length", async () => {
    background.host = "passport.baidu.com"
    const view = renderHook(() => useGeneratorState())
    await waitFor(() => expect(view.result.current?.value).toHaveLength(14))
    expect(view.result.current?.passwordOptions.length).toBe(14)
    act(() => view.result.current?.updatePasswordOptions({ symbols: false }))
    expect(view.result.current?.value).toMatch(/^[a-zA-Z0-9]{14}$/)
    expect(await getGeneratorOptions()).toEqual(defaultGeneratorOptions)
  })

  it("keeps a preview local until saved and invalidates the value after changing sites", async () => {
    background.host = "example.com"
    const view = renderHook(() => useGeneratorState())
    await waitFor(() => expect(view.result.current?.value).toHaveLength(20))
    act(() => view.result.current?.updatePasswordOptions({ length: 19 }))
    expect(await getGeneratorOptions()).toEqual(defaultGeneratorOptions)
    act(() => view.result.current?.profile.reset())
    expect(view.result.current?.value).toHaveLength(20)
    act(() => view.result.current?.updatePasswordOptions({ length: 21 }))
    await act(async () => {
      await view.result.current?.profile.save("default")
    })
    expect((await getGeneratorOptions()).length).toBe(21)
    expect((await getSettings()).sites).toHaveLength(0)
    const password = view.result.current?.value
    view.unmount()
    background.host = "other.example.com"
    const other = renderHook(() => useGeneratorState())
    await waitFor(() => expect(other.result.current?.value).toHaveLength(21))
    expect(other.result.current?.value).not.toBe(password)
  })

  it("clears the old username and ignores an alias for a previous service", async () => {
    const { result } = renderHook(() => useGeneratorState())
    await waitFor(() => expect(result.current).not.toBeNull())
    act(() => result.current?.chooseKind("username"))
    await waitFor(() => expect(result.current?.value).toBeTruthy())
    act(() =>
      result.current?.updateUsername({
        type: "forwarded",
        forwardingService: "simplelogin",
      }),
    )
    expect(result.current?.value).toBeNull()
    expect(background.requests).not.toContain("generator.forwardedEmail")
    await act(async () => {
      const request = result.current?.generateForwardedAlias()
      result.current?.updateUsername({ forwardingService: "addyio" })
      await request
    })
    expect(result.current?.value).toBeNull()
    await act(async () => {
      await result.current?.generateForwardedAlias()
    })
    expect(result.current?.value).toBe("alias@example.test")
  })

  it("keeps a new password when a pending alias arrives", async () => {
    const { result } = renderHook(() => useGeneratorState())
    await waitFor(() => expect(result.current?.value).toBeTruthy())
    act(() => result.current?.chooseKind("username"))
    act(() => result.current?.updateUsername({ type: "forwarded" }))
    const generator = result.current
    if (!generator) throw new Error("The generator did not load")
    await act(async () => {
      const request = generator.generateForwardedAlias()
      generator.chooseKind("password")
      generator.updatePasswordOptions({ length: 35 })
      await request
    })
    expect(result.current?.value).toHaveLength(35)
    act(() => result.current?.chooseKind("username"))
    expect(result.current?.value).toBe("alias@example.test")
  })

  it("asks the forwarding service for one alias from a fast double press", async () => {
    const { result } = renderHook(() => useGeneratorState())
    await waitFor(() => expect(result.current).not.toBeNull())
    const generator = result.current
    if (!generator) throw new Error("The generator did not load")

    // Both presses land before the view renders again, as a fast double press can.
    await act(async () => {
      void generator.generateForwardedAlias()
      void generator.generateForwardedAlias()
    })

    expect(
      background.requests.filter((type) => type === "generator.forwardedEmail"),
    ).toHaveLength(1)
  })
})
