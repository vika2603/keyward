// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { useGeneratorState } from "./use-generator-state"

/** What the generator asks the background. */
const background = vi.hoisted(() => ({ requests: [] as string[] }))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string) => {
    background.requests.push(type)
    if (type === "generator.forwardedEmail")
      return { alias: "alias@example.test" }
    return null
  },
}))

beforeEach(() => {
  fakeBrowser.reset()
  background.requests = []
})
afterEach(cleanup)

describe("generator state", () => {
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
