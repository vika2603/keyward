import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { secretCopied } from "@/lib/clipboard-message"
import { updateSettings } from "@/lib/settings"
import { CLEAR_CLIPBOARD_ALARM, clearClipboard, copyText } from "./clipboard"

beforeEach(() => {
  fakeBrowser.reset()
  vi.restoreAllMocks()
})

describe("copyText", () => {
  it("drops the previous timer when the next copy uses Never", async () => {
    vi.spyOn(fakeBrowser.runtime, "getContexts").mockResolvedValue([
      {},
    ] as never)
    vi.spyOn(fakeBrowser.runtime, "sendMessage").mockResolvedValue({
      ok: true,
    } as never)
    await copyText("first", true)
    expect(await secretCopied.getValue()).toBe(true)
    expect(await fakeBrowser.alarms.get(CLEAR_CLIPBOARD_ALARM)).toBeDefined()
    await updateSettings({ clipboardClearSeconds: null })
    await copyText("second", true)
    expect(await fakeBrowser.alarms.get(CLEAR_CLIPBOARD_ALARM)).toBeUndefined()
    await copyText("", false)
    expect(await secretCopied.getValue()).toBe(false)
  })

  it("does not clear a newer copy when an old alarm fires during its write", async () => {
    vi.spyOn(fakeBrowser.runtime, "getContexts").mockResolvedValue([
      {},
    ] as never)
    const write = vi
      .spyOn(fakeBrowser.runtime, "sendMessage")
      .mockResolvedValue({ ok: true } as never)
    const expired = Date.now()
    await Promise.all([copyText("new", true), clearClipboard(expired)])
    expect(write).toHaveBeenCalledTimes(1)
    const next = await fakeBrowser.alarms.get(CLEAR_CLIPBOARD_ALARM)
    if (!next) throw new Error("Expected a new clipboard timer")
    await clearClipboard(next.scheduledTime)
    expect(write).toHaveBeenLastCalledWith({ keywardOffscreen: 1, text: "" })
  })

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
