import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { clipboardMessage } from "@/lib/clipboard-message"
import { secretCopied } from "@/lib/clipboard-state"
import { Diagnostics, diagnostics } from "@/lib/diagnostics"
import { updateSettings } from "@/lib/settings"
import { CLEAR_CLIPBOARD_ALARM, clearClipboard, copyText } from "./clipboard"

afterEach(() => {
  diagnostics.setRecording(false)
  diagnostics.clear()
})

beforeEach(() => {
  fakeBrowser.reset()
  vi.restoreAllMocks()
  vi.spyOn(fakeBrowser.offscreen, "closeDocument").mockResolvedValue()
})

describe("offscreen clipboard messages", () => {
  it("preserves the exact text, including a clear request", () => {
    for (const text of ["", " test\n "]) {
      const request = clipboardMessage.write(text)
      expect(request).toStrictEqual({ keywardOffscreen: 1, text })
      expect(clipboardMessage.isWrite(request)).toBe(true)
    }
    expect(clipboardMessage.reply(true)).toStrictEqual({ ok: true })
    expect(clipboardMessage.reply(false)).toStrictEqual({ ok: false })
  })

  it("ignores unrelated and malformed messages", () => {
    for (const message of [
      null,
      undefined,
      false,
      [],
      { text: "example" },
      { keywardOffscreen: "1", text: "" },
      { keywardOffscreen: 1, text: 0 },
      { keywardOffscreen: 1 },
    ])
      expect(clipboardMessage.isWrite(message)).toBe(false)
  })
})

describe("copyText", () => {
  it("reports one debug outcome per offscreen write without clipboard or error text", async () => {
    diagnostics.setRecording(true)
    const withSpan = vi.spyOn(Diagnostics.prototype, "withSpan")
    vi.spyOn(fakeBrowser.runtime, "getContexts").mockResolvedValue([
      {},
    ] as never)
    vi.spyOn(fakeBrowser.runtime, "sendMessage")
      .mockResolvedValueOnce({ ok: true } as never)
      .mockRejectedValueOnce(new Error("fixture-only"))
    await copyText("fixture-only", false)
    await expect(copyText("fixture-only", false)).rejects.toMatchObject({
      code: "clipboard",
    })
    const meta = {
      channel: "clipboard",
      source: "background",
      operation: "write",
    }
    expect(withSpan.mock.calls.map(([activity]) => activity)).toEqual([
      meta,
      meta,
    ])
    const entries = diagnostics.snapshot.entries
    expect(entries).toMatchObject([
      { status: "error", error: "clipboard" },
      { status: "ok" },
    ])
    expect(JSON.stringify(entries)).not.toContain("fixture-only")
  })

  it("keeps queued requests distinct even when offscreen setup fails", async () => {
    diagnostics.setRecording(true)
    const failure = new Error("private-setup-error")
    vi.spyOn(fakeBrowser.runtime, "getContexts")
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce([{}] as never)
    const send = vi
      .spyOn(fakeBrowser.runtime, "sendMessage")
      .mockResolvedValue({ ok: true } as never)
    const failed = copyText("private-one", false, 51)
    const succeeded = copyText("private-two", false, 52)
    await expect(failed).rejects.toBe(failure)
    await succeeded
    expect(diagnostics.snapshot.entries).toMatchObject([
      { parentId: 52, status: "ok" },
      { parentId: 51, status: "error", error: "clipboard" },
    ])
    expect(JSON.stringify(diagnostics.snapshot)).not.toContain("private-")
    expect(send).toHaveBeenCalledExactlyOnceWith(
      clipboardMessage.write("private-two"),
    )
    expect(fakeBrowser.offscreen.closeDocument).toHaveBeenCalledOnce()
  })

  it("closes each document before the next copy or timed clear", async () => {
    const withSpan = vi.spyOn(Diagnostics.prototype, "withSpan")
    const actions: string[] = []
    vi.spyOn(fakeBrowser.runtime, "getContexts").mockResolvedValue([] as never)
    vi.spyOn(fakeBrowser.offscreen, "createDocument").mockImplementation(
      async () => {
        actions.push("open")
      },
    )
    vi.spyOn(fakeBrowser.runtime, "sendMessage").mockImplementation(
      async () => {
        actions.push("write")
        return { ok: true } as never
      },
    )
    vi.mocked(fakeBrowser.offscreen.closeDocument).mockImplementation(
      async () => {
        actions.push("close")
      },
    )
    await Promise.all([copyText("one", true), copyText("two", true)])
    const alarm = await fakeBrowser.alarms.get(CLEAR_CLIPBOARD_ALARM)
    if (!alarm) throw new Error("Missing clear alarm")
    await clearClipboard(alarm.scheduledTime)
    expect(actions).toEqual(Array(3).fill(["open", "write", "close"]).flat())
    expect(withSpan).not.toHaveBeenCalled()
  })

  it("keeps the clear alarm when the document has already closed", async () => {
    vi.spyOn(fakeBrowser.runtime, "getContexts").mockResolvedValue([
      {},
    ] as never)
    vi.spyOn(fakeBrowser.runtime, "sendMessage").mockResolvedValue({
      ok: true,
    } as never)
    vi.mocked(fakeBrowser.offscreen.closeDocument).mockRejectedValueOnce(
      new Error("Already closed"),
    )
    await copyText("secret", true)
    expect(await fakeBrowser.alarms.get(CLEAR_CLIPBOARD_ALARM)).toBeDefined()
  })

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

  it.each([
    undefined,
    null,
    true,
    {},
    { ok: false },
    { ok: 1 },
    { ok: "true" },
  ])("fails without retrying when the offscreen reply is %j", async (reply) => {
    vi.spyOn(fakeBrowser.runtime, "getContexts").mockResolvedValue([
      {},
    ] as never)
    const send = vi
      .spyOn(fakeBrowser.runtime, "sendMessage")
      .mockResolvedValue(reply as never)
    await expect(copyText("sample", false)).rejects.toMatchObject({
      code: "clipboard",
    })
    expect(send).toHaveBeenCalledOnce()
    expect(fakeBrowser.offscreen.closeDocument).toHaveBeenCalledOnce()
  })

  it("reports a disconnected offscreen document without retrying or scheduling a clear", async () => {
    vi.spyOn(fakeBrowser.runtime, "getContexts").mockResolvedValue([
      {},
    ] as never)
    const send = vi
      .spyOn(fakeBrowser.runtime, "sendMessage")
      .mockRejectedValue(new Error("Disconnected"))
    await expect(copyText("sample", true)).rejects.toMatchObject({
      code: "clipboard",
    })
    expect(send).toHaveBeenCalledOnce()
    expect(fakeBrowser.offscreen.closeDocument).toHaveBeenCalledOnce()
    expect(await fakeBrowser.alarms.get(CLEAR_CLIPBOARD_ALARM)).toBeUndefined()
  })
})
