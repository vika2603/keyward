import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { keepWorkerRunning } from "./worker-lifetime"

/** Chrome stops a worker that goes this long without an event or an extension call. */
const IDLE_LIMIT_MS = 30_000

let calledAt: number[]

beforeEach(() => {
  vi.useFakeTimers()
  calledAt = []
  vi.spyOn(fakeBrowser.runtime, "getPlatformInfo").mockImplementation(
    async () => {
      calledAt.push(Date.now())
      return { os: "mac", arch: "arm64" } as Browser.runtime.PlatformInfo
    },
  )
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it("never lets the worker look idle while the work goes on, and lets it stop afterwards", async () => {
  const startedAt = Date.now()
  let finish: (value: string) => void = () => {}
  const work = keepWorkerRunning(
    new Promise<string>((resolve) => {
      finish = resolve
    }),
  )
  await vi.advanceTimersByTimeAsync(5 * 60_000)
  const moments = [startedAt, ...calledAt, Date.now()]
  const gaps = moments.slice(1).map((at, index) => at - (moments[index] ?? 0))
  expect(Math.max(...gaps)).toBeLessThan(IDLE_LIMIT_MS)

  finish("done")
  await expect(work).resolves.toBe("done")
  const callsWhileWorking = calledAt.length
  await vi.advanceTimersByTimeAsync(60_000)
  expect(calledAt).toHaveLength(callsWhileWorking)
})

it("lets the worker stop once the work fails", async () => {
  const work = keepWorkerRunning(Promise.reject(new Error("No answer")))
  await expect(work).rejects.toThrow("No answer")
  await vi.advanceTimersByTimeAsync(60_000)
  expect(calledAt).toHaveLength(0)
})
