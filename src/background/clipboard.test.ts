import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { copyText } from "./clipboard"

beforeEach(() => {
  fakeBrowser.reset()
  vi.restoreAllMocks()
})

describe("copyText", () => {
  it("reports a write the offscreen document could not make with a code of its own", async () => {
    // The offscreen document is open already and answers that the copy failed.
    vi.spyOn(fakeBrowser.runtime, "getContexts").mockResolvedValue([
      {},
    ] as never)
    vi.spyOn(fakeBrowser.runtime, "sendMessage").mockResolvedValue({
      ok: false,
    } as never)
    await expect(copyText("someone", false)).rejects.toMatchObject({
      code: "clipboard",
    })
  })
})
