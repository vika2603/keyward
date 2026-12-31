import { describe, expect, it, vi } from "vitest"
import type { Sender } from "@/lib/messaging"
import type {
  HelperMessage,
  RequestOptions,
} from "@/lib/providers/apple/helper-port"
import { expectErrorCode } from "@/lib/test-support"
import { debugHandlers } from "./debug"

const sender: Sender = { kind: "options", documentId: "first" }
function setup() {
  const helper = {
    getState: vi.fn(() => ({ phase: "unpaired" as const })),
    ensureConnected: vi.fn(async () => {}),
    startPairing: vi.fn(async () => {}),
    cancelPairing: vi.fn(async () => {}),
    submitCode: vi.fn(async () => {}),
    lock: vi.fn(),
    post: vi.fn(),
    ask: vi.fn(
      async (
        message: HelperMessage,
        _options: RequestOptions,
      ): Promise<HelperMessage> => ({ cmd: 3, echoed: message }),
    ),
    exchange: vi.fn(async () => ({ STATUS: 31, detail: "test" })),
  }
  const handlers = debugHandlers(helper)
  return {
    helper,
    handlers,
    send: handlers["options.appleProtocol"].handle,
    cancel: handlers["options.cancelAppleProtocol"].handle,
  }
}

const plain = {
  kind: "rawPlain",
  cmd: 42,
  message: { payload: "test" },
  replyCmd: 7,
  timeoutMs: 5000,
  requestId: "req-plain",
}

describe("debug protocol handler", () => {
  it("only allows the options page, and inspecting state never starts pairing", async () => {
    const { handlers, helper } = setup()
    for (const handler of Object.values(handlers))
      expect(handler.allow).toEqual(["options"])
    await handlers["options.appleSession"].handle({ kind: "state" }, sender)
    expect(helper.startPairing).not.toHaveBeenCalled()
    expect(helper.ensureConnected).not.toHaveBeenCalled()
  })

  it("forwards a plain request and returns the native reply", async () => {
    const { send, helper, cancel } = setup()
    await expect(send(plain, sender)).resolves.toEqual({
      cmd: 3,
      echoed: { cmd: 42, payload: "test" },
    })
    expect(helper.ask).toHaveBeenCalledWith(
      { cmd: 42, payload: "test" },
      expect.objectContaining({ replyCmd: 7, timeoutMs: 5000 }),
    )
    expect(cancel(plain, sender)).toBe(false)
  })

  it.each([{ url: "outer.example.test" }, {}])(
    "keeps query fields separate and returns non-success replies with %o",
    async (outer) => {
      const { send, helper } = setup()
      const body = { ACT: 5, URL: "example.test", extra: [1, 2] }
      await expect(
        send(
          {
            kind: "rawQuery",
            cmd: 4,
            qid: "custom",
            ...outer,
            body,
            requestId: "req-query",
            timeoutMs: 15000,
            replyCmd: 8,
          },
          sender,
        ),
      ).resolves.toEqual({ STATUS: 31, detail: "test" })
      expect(helper.exchange.mock.calls[0]).toStrictEqual([
        { cmd: 4, qid: "custom", ...outer },
        { ACT: 5, URL: "example.test", extra: [1, 2] },
        expect.objectContaining({ timeoutMs: 15000, replyCmd: 8 }),
      ])
    },
  )

  it("rejects duplicates per document and releases the ID after cancellation", async () => {
    const { send, cancel, helper } = setup()
    helper.ask.mockImplementationOnce(
      (_message, { signal }) =>
        new Promise((_, reject) =>
          signal?.addEventListener("abort", () => reject(signal.reason)),
        ),
    )
    const waiting = send(plain, sender)
    const other = { ...sender, documentId: "other" }
    await expect(send(plain, sender)).rejects.toMatchObject({
      code: "invalidInput",
      message: "Duplicate request ID",
    })
    await expect(send(plain, other)).resolves.toMatchObject({ cmd: 3 })
    expect(helper.ask).toHaveBeenCalledTimes(2)
    expect(cancel(plain, other)).toBe(false)
    expect(cancel(plain, sender)).toBe(true)
    expect(cancel(plain, sender)).toBe(false)
    await expectErrorCode(Promise.resolve(waiting), "cancelled")
    expect(cancel(plain, sender)).toBe(false)
    await expect(send(plain, sender)).resolves.toMatchObject({ cmd: 3 })
    expect(helper.lock).not.toHaveBeenCalled()
  })

  it("releases the same ID after synchronous and asynchronous helper failures", async () => {
    const { send, cancel, helper } = setup()
    helper.ask.mockImplementationOnce(() => {
      throw new Error("Not connected")
    })
    await expect(send(plain, sender)).rejects.toThrow("Not connected")
    expect(cancel(plain, sender)).toBe(false)

    helper.exchange.mockRejectedValueOnce(new Error("Timed out"))
    const query = {
      kind: "rawQuery",
      cmd: 4,
      qid: "custom",
      body: {},
      requestId: plain.requestId,
      timeoutMs: 100,
    }
    await expect(send(query, sender)).rejects.toThrow("Timed out")
    expect(cancel(query, sender)).toBe(false)
    await expect(send(query, sender)).resolves.toMatchObject({ STATUS: 31 })
  })

  it("does not fabricate a helper reply to a one-way message", async () => {
    const { send, helper } = setup()
    await expect(
      send({ ...plain, kind: "rawPost" }, sender),
    ).resolves.toBeNull()
    expect(helper.post).toHaveBeenCalledWith({ cmd: 42, payload: "test" })
    expect(helper.ask).not.toHaveBeenCalled()
  })

  it.each([
    { cmd: -1 },
    { cmd: 2.5 },
    { message: [] },
    { timeoutMs: 0 },
    { timeoutMs: 2 ** 31 },
    { replyCmd: -1 },
    { requestId: "" },
  ])("rejects malformed transport parameters %o", async (invalid) => {
    const { send, helper } = setup()
    await expectErrorCode(
      Promise.resolve(send({ ...plain, ...invalid }, sender)),
      "invalidInput",
    )
    expect(helper.ask).not.toHaveBeenCalled()
    await expect(send(plain, sender)).resolves.toMatchObject({ cmd: 3 })
  })
})
