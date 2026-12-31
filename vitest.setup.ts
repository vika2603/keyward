import { afterEach, vi } from "vitest"

// happy-dom has no idle callbacks. What waits for one only loads something ahead of its use, so in a
// test the page is never idle.
globalThis.requestIdleCallback ??= () => 0
globalThis.cancelIdleCallback ??= () => {}

// Run after each suite's DOM and extension teardown. A failed case must not leak its clock or browser stubs.
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
