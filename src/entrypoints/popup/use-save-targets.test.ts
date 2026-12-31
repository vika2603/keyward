// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { callBackground, type SaveTarget } from "@/background/api"
import { notifyError } from "@/components/keyward/notify"
import { bitwardenAccount } from "@/lib/providers/test-support"
import { useSaveTargets } from "./use-save-targets"

vi.mock("@/background/api", () => ({ callBackground: vi.fn() }))
vi.mock("@/components/keyward/notify", () => ({ notifyError: vi.fn() }))

const TARGET: SaveTarget = bitwardenAccount("bitwarden:account", "Personal")
const RESPONSE = {
  targets: [TARGET],
  unsupported: [],
  defaultTarget: TARGET.id,
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

it("looks up the initial site immediately and waits for later typing to pause", async () => {
  vi.useFakeTimers()
  vi.mocked(callBackground).mockResolvedValue(RESPONSE)
  const chooseTarget =
    vi.fn<(choose: (current: string | null) => string | null) => void>()
  const { result, rerender } = renderHook(
    ({ site }) => useSaveTargets(site, chooseTarget),
    { initialProps: { site: "first.example" } },
  )
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(result.current.targets).toEqual([TARGET])
  const choose = chooseTarget.mock.calls[0]?.[0]
  expect(choose?.(TARGET.id)).toBe(TARGET.id)
  expect(choose?.("missing")).toBe(TARGET.id)
  rerender({ site: "second.example" })
  await act(() => vi.advanceTimersByTimeAsync(100))
  rerender({ site: "third.example" })
  await act(() => vi.advanceTimersByTimeAsync(199))
  expect(callBackground).toHaveBeenCalledTimes(1)
  await act(() => vi.advanceTimersByTimeAsync(1))
  expect(callBackground).toHaveBeenCalledTimes(2)
  expect(callBackground).toHaveBeenLastCalledWith("popup.saveTargets", {
    site: "third.example",
  })
})

it("ignores a previous site's response once a newer site has been requested", async () => {
  vi.useFakeTimers()
  let finishOldRequest = (_response: typeof RESPONSE) => {}
  const oldRequest = new Promise<typeof RESPONSE>((resolve) => {
    finishOldRequest = resolve
  })
  vi.mocked(callBackground)
    .mockResolvedValue(RESPONSE)
    .mockReturnValueOnce(oldRequest)
  const chooseTarget = vi.fn()
  const { result, rerender } = renderHook(
    ({ site }) => useSaveTargets(site, chooseTarget),
    { initialProps: { site: "first.example" } },
  )
  await act(() => vi.advanceTimersByTimeAsync(0))
  rerender({ site: "second.example" })
  await act(() => vi.advanceTimersByTimeAsync(200))
  await act(async () => {
    finishOldRequest({
      targets: [],
      unsupported: [],
      defaultTarget: "outdated",
    })
    await oldRequest
  })
  expect(result.current.targets).toEqual([TARGET])
  expect(chooseTarget).toHaveBeenCalledOnce()
})

it("ignores a failed lookup after the form has closed", async () => {
  vi.useFakeTimers()
  const { promise, reject } = Promise.withResolvers<typeof RESPONSE>()
  vi.mocked(callBackground).mockReturnValueOnce(promise)
  const chooseTarget = vi.fn()
  const { unmount } = renderHook(() =>
    useSaveTargets("example.com", chooseTarget),
  )
  await act(() => vi.advanceTimersByTimeAsync(0))
  unmount()
  reject(new Error("No longer available"))
  await promise.catch(() => {})
  expect(chooseTarget).not.toHaveBeenCalled()
  expect(notifyError).not.toHaveBeenCalled()
})

it("prefers the active provider, honoring its default account and later manual choices", async () => {
  vi.useFakeTimers()
  const apple: SaveTarget = {
    ...TARGET,
    id: "apple",
    kind: "apple",
    label: "Passwords",
  }
  const work = { ...TARGET, id: "work" }
  const targets = [apple, TARGET, work]
  for (const [defaultTarget, expected] of [
    [apple.id, TARGET.id],
    [work.id, work.id],
  ] as const) {
    vi.mocked(callBackground).mockResolvedValue({
      ...RESPONSE,
      targets,
      defaultTarget,
    })
    const choose =
      vi.fn<(choose: (current: string | null) => string | null) => void>()
    const { unmount } = renderHook(() =>
      useSaveTargets("example.test", choose, "bitwarden"),
    )
    await act(() => vi.advanceTimersByTimeAsync(0))
    const action = choose.mock.calls[0]?.[0]
    expect(action?.(null)).toBe(expected)
    expect(action?.(apple.id)).toBe(apple.id)
    unmount()
  }
})
