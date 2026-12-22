import { beforeEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { sessionMap } from "./session-map"

beforeEach(() => fakeBrowser.reset())

describe("session map writes", () => {
  it("keeps concurrent changes from different tabs and serializes changes to one tab", async () => {
    const values = sessionMap<number>("session:test.values")
    await Promise.all([
      values.update(1, (previous) => (previous ?? 0) + 1),
      values.update(2, () => 20),
      values.update(1, (previous) => (previous ?? 0) + 1),
    ])
    expect(await values.get(1)).toBe(2)
    expect(await values.get(2)).toBe(20)

    await Promise.all([
      values.remove(1),
      values.update(2, (previous) => (previous ?? 0) + 1),
    ])
    expect(await values.get(1)).toBeUndefined()
    expect(await values.get(2)).toBe(21)
  })

  it("runs later writes after an earlier change fails", async () => {
    const values = sessionMap<number>("session:test.values")
    const failed = values.update(1, () => {
      throw new Error("The change failed")
    })
    const next = values.update(2, () => 20)
    await expect(failed).rejects.toThrow("The change failed")
    await next
    expect(await values.get(1)).toBeUndefined()
    expect(await values.get(2)).toBe(20)
  })
})
