import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { Diagnostics, diagnostics } from "@/lib/diagnostics"
import {
  checkHelper,
  type HelperMessage,
  HelperPort,
  payloadOf,
} from "./helper-port"
import { HelperSession } from "./helper-session"
import { Cmd, QueryStatus } from "./protocol"

/** The fake runtime, whose lastError the browser sets while a port closes. */
const runtime = fakeBrowser.runtime as { lastError?: { message: string } }

/** A native port the test answers for the helper; nothing reaches a real one. */
function fakeNativePort() {
  const messageListeners = new Set<(message: unknown) => void>()
  const disconnectListeners = new Set<() => void>()
  const port = {
    postMessage: vi.fn(),
    disconnect: vi.fn(),
    onMessage: {
      addListener: (listener: (message: unknown) => void) =>
        messageListeners.add(listener),
    },
    onDisconnect: {
      addListener: (listener: () => void) => disconnectListeners.add(listener),
    },
  }
  vi.spyOn(fakeBrowser.runtime, "connectNative").mockReturnValue(port as never)
  return {
    port,
    reply: (message: unknown) => {
      for (const listener of messageListeners) listener(message)
    },
    /** Closes the port as Chrome does, with the reason in runtime.lastError. */
    close: (reason: string) => {
      runtime.lastError = { message: reason }
      for (const listener of disconnectListeners) listener()
      runtime.lastError = undefined
    },
  }
}

// The normal journal has one row per request. TRACE adds transport steps.
beforeEach(() => diagnostics.configure("DEBUG"))
afterEach(() => {
  diagnostics.configure("TRACE")
  vi.useRealTimers()
  diagnostics.setRecording(false)
  diagnostics.clear()
  vi.restoreAllMocks()
})

describe("checkHelper", () => {
  it("tells a missing host manifest from the reason Chrome gives", async () => {
    const helper = fakeNativePort()
    const check = checkHelper(1000)
    helper.close("Specified native messaging host not found.")
    await expect(check).resolves.toMatchObject({
      reached: false,
      problem: "notSetUp",
    })
  })

  it("reaches the helper once it says hello, then lets it go", async () => {
    const helper = fakeNativePort()
    const check = checkHelper(1000)
    expect(helper.port.postMessage).toHaveBeenCalledWith({ cmd: Cmd.Hello })
    helper.reply({ cmd: Cmd.Hello, capabilities: {} })
    await expect(check).resolves.toEqual({ reached: true })
    expect(helper.port.disconnect).toHaveBeenCalledOnce()
  })

  it("gives up on a helper that never answers", async () => {
    vi.useFakeTimers()
    const helper = fakeNativePort()
    const check = checkHelper(1000)
    await vi.advanceTimersByTimeAsync(1000)
    await expect(check).resolves.toMatchObject({
      reached: false,
      problem: "helperStopped",
    })
    expect(helper.port.disconnect).toHaveBeenCalledOnce()
  })
})

describe("HelperPort.request", () => {
  /** A connected port over a fake helper, with the messages sent to it. */
  function openPort() {
    const helper = fakeNativePort()
    const onNotification = vi.fn()
    const port = new HelperPort({
      onNotification,
      onDisconnect: () => {},
    })
    port.connect()
    const sent = () =>
      helper.port.postMessage.mock.calls.map(
        ([message]) => message as HelperMessage,
      )
    /** Answers a sent message as the helper does, echoing its tab and frame IDs. */
    const answer = (request: HelperMessage | undefined, reply: object) =>
      helper.reply({
        tabId: request?.tabId,
        frameId: request?.frameId,
        ...reply,
      })
    return { helper, port, sent, answer, onNotification }
  }

  const listingCmd = 4
  const saveCmd = 6
  const passwordCmd = 5

  it("keeps the activity log empty until the user starts recording", async () => {
    const begin = vi.spyOn(Diagnostics.prototype, "begin")
    const event = vi.spyOn(Diagnostics.prototype, "event")
    const { helper, port } = openPort()
    port.post({ cmd: Cmd.LaunchPasswordsApp })
    const pending = port.request({ cmd: Cmd.Hello }, { timeoutMs: 1000 })
    helper.reply({ cmd: Cmd.OneTimeCodeAvailable })
    helper.reply({ cmd: Cmd.Hello })
    await pending

    expect(begin).not.toHaveBeenCalled()
    expect(event).not.toHaveBeenCalled()
  })

  it("reports one safe activity per request, post and known notification while recording", async () => {
    const { helper, port, sent, answer } = openPort()
    const message = { cmd: 42, payload: "fixture-only", url: "example.test" }
    diagnostics.setRecording(true)
    const begin = vi.spyOn(Diagnostics.prototype, "begin")
    const event = vi.spyOn(Diagnostics.prototype, "event")
    const stats = { action: 5, frames: 2 }
    const pending = port.request(message, {
      timeoutMs: 1000,
      replyCmd: 7,
      tagged: true,
      parentId: 23,
      stats,
    })
    const request = sent()[0]
    expect(request).not.toHaveProperty("stats")
    expect(request).not.toHaveProperty("parentId")
    helper.reply({ cmd: Cmd.OneTimeCodeAvailable, payload: "fixture" })
    helper.reply({ cmd: 41, payload: "ignored" })
    expect(diagnostics.snapshot.entries.map(({ status }) => status)).toEqual([
      "event",
    ])
    answer(request, { cmd: 7, payload: "reply" })
    await pending
    port.post({ cmd: Cmd.LaunchPasswordsApp, searchQueryURL: "example.test" })
    expect(begin.mock.calls).toStrictEqual([
      [
        {
          channel: "apple",
          source: "background",
          operation: "Custom",
          cmd: 42,
          replyCmd: 7,
          parentId: 23,
          params: {
            ...stats,
            tagged: true,
            newestOnly: false,
            hasTimeout: true,
            timeoutMs: 1000,
          },
        },
      ],
      [
        {
          channel: "apple",
          source: "background",
          operation: "LaunchPasswordsApp",
          cmd: Cmd.LaunchPasswordsApp,
        },
      ],
    ])
    expect(event).toHaveBeenCalledExactlyOnceWith({
      channel: "apple",
      source: "helper",
      operation: "OneTimeCodeAvailable",
      cmd: Cmd.OneTimeCodeAvailable,
    })
    expect(diagnostics.snapshot.entries.map(({ status }) => status)).toEqual([
      "ok",
      "event",
      "ok",
    ])
  })

  it("records terminal reasons once without passing exception text to diagnostics", async () => {
    diagnostics.setRecording(true)
    vi.useFakeTimers()
    const { helper, port } = openPort()
    const message = { cmd: Cmd.Hello }
    const options = { timeoutMs: 1000, newestOnly: true }
    const first = port.request(message, options)
    const controller = new AbortController()
    const second = port.request(message, {
      ...options,
      signal: controller.signal,
    })
    await expect(first).rejects.toThrow("Replaced")
    controller.abort(new Error("fixture-only"))
    await expect(second).rejects.toThrow("fixture-only")
    const timedOut = expect(port.request(message, options)).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(1000)
    await timedOut
    const waiting = port.request(message, options)
    helper.close("fixture-only")
    await expect(waiting).rejects.toThrow("fixture-only")
    const entries = diagnostics.snapshot.entries
    expect(entries).toMatchObject([
      { status: "error", error: "disconnected" },
      { status: "error", error: "timeout" },
      { status: "cancelled", error: "cancelled" },
      { status: "cancelled", error: "superseded" },
    ])
    expect(JSON.stringify(entries)).not.toContain("fixture-only")
  })

  it("keeps pushes separate from replies even when the requested command matches", async () => {
    const { helper, port, onNotification } = openPort()
    const controller = new AbortController()
    const pending = port.request(
      { cmd: 40 },
      {
        timeoutMs: 1000,
        tagged: true,
        signal: controller.signal,
        replyCmd: Cmd.OneTimeCodeAvailable,
      },
    )
    helper.reply({ cmd: Cmd.OneTimeCodeAvailable, payload: "fixture-only" })
    helper.reply({ cmd: Cmd.ReloginNeeded })
    helper.reply({ cmd: Cmd.PasswordsDisabled })
    helper.reply({ cmd: 41 })
    expect(onNotification.mock.calls).toEqual([[15], [10], [9]])
    controller.abort(new Error("cancelled"))
    await expect(pending).rejects.toThrow("cancelled")
  })

  it("prefers a matching tagged wait over an earlier untagged one", async () => {
    const { port, sent, answer, helper } = openPort()
    const untagged = port.request({ cmd: Cmd.Hello }, { timeoutMs: 1000 })
    const tagged = port.request(
      { cmd: Cmd.Hello },
      { timeoutMs: 1000, tagged: true },
    )
    answer(sent()[1], { cmd: Cmd.Hello, result: "tagged" })
    helper.reply({ cmd: Cmd.Hello, result: "untagged" })
    await expect(tagged).resolves.toMatchObject({ result: "tagged" })
    await expect(untagged).resolves.toMatchObject({ result: "untagged" })
  })

  it("ignores late messages from a previous connection", async () => {
    const { helper: previous, port, onNotification } = openPort()
    port.disconnect()
    const current = fakeNativePort()
    port.connect()
    const waiting = port.request({ cmd: Cmd.Hello }, { timeoutMs: 1000 })
    previous.reply({ cmd: Cmd.Hello, result: "old" })
    previous.reply({ cmd: Cmd.ReloginNeeded })
    current.reply({ cmd: Cmd.Hello, result: "current" })
    await expect(waiting).resolves.toMatchObject({ result: "current" })
    expect(onNotification).not.toHaveBeenCalled()
  })

  it("drops a reply that comes after its request gave up, so it cannot answer the next one", async () => {
    vi.useFakeTimers()
    const { port, sent, answer } = openPort()
    const first = port.request(
      { cmd: listingCmd, url: "first.example" },
      { timeoutMs: 1000, tagged: true },
    )
    const firstGaveUp = expect(first).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(1000)
    await firstGaveUp
    const second = port.request(
      { cmd: listingCmd, url: "second.example" },
      { timeoutMs: 1000, tagged: true },
    )
    const [late, current] = sent()
    answer(late, { cmd: listingCmd, url: "first.example" })
    answer(current, { cmd: listingCmd, url: "second.example" })
    await expect(second).resolves.toMatchObject({ url: "second.example" })
  })

  it("gives a save and a listing that wait at once each their own reply", async () => {
    const { port, sent, answer } = openPort()
    const save = port.request(
      { cmd: saveCmd },
      { timeoutMs: 1000, replyCmd: listingCmd, tagged: true },
    )
    const listing = port.request(
      { cmd: listingCmd },
      { timeoutMs: 1000, tagged: true },
    )
    const [saveRequest, listingRequest] = sent()
    answer(listingRequest, { cmd: listingCmd, answers: "listing" })
    answer(saveRequest, { cmd: listingCmd, answers: "save" })
    await expect(listing).resolves.toMatchObject({ answers: "listing" })
    await expect(save).resolves.toMatchObject({ answers: "save" })
  })

  it("reports unlimited waits without inventing a timeout or parent", async () => {
    const { port, sent, answer } = openPort()
    diagnostics.setRecording(true)
    const waiting = port.request(
      { cmd: passwordCmd },
      { timeoutMs: null, newestOnly: true },
    )
    answer(sent()[0], { cmd: passwordCmd })
    await waiting
    const entry = diagnostics.snapshot.entries[0]
    expect(entry?.params).toStrictEqual({
      tagged: false,
      newestOnly: true,
      hasTimeout: false,
    })
    expect(entry).not.toHaveProperty("parentId")
  })

  it("lets a newer read replace one still waiting, and drops the late answer to the old one", async () => {
    const { port, sent, answer } = openPort()
    const options = { timeoutMs: null, tagged: true, newestOnly: true }
    const older = port.request({ cmd: passwordCmd }, options)
    const olderReplaced = expect(older).rejects.toThrow("Replaced")
    const newer = port.request({ cmd: passwordCmd }, options)
    await olderReplaced
    const [olderRequest, newerRequest] = sent()
    answer(olderRequest, { cmd: passwordCmd, answers: "older" })
    answer(newerRequest, { cmd: passwordCmd, answers: "newer" })
    await expect(newer).resolves.toMatchObject({ answers: "newer" })
  })

  it("cancels one waiter, drops its late reply and keeps other requests alive", async () => {
    vi.useFakeTimers()
    const { helper, port, sent, answer } = openPort()
    const controller = new AbortController()
    const options = { timeoutMs: 1000, tagged: true }
    const waiting = port.request(
      { cmd: listingCmd },
      { ...options, signal: controller.signal },
    )
    const next = port.request({ cmd: listingCmd }, options)
    controller.abort()
    await expect(waiting).rejects.toMatchObject({ name: "AbortError" })
    expect(vi.getTimerCount()).toBe(1)
    expect(helper.port.disconnect).not.toHaveBeenCalled()
    const [late, current] = sent()
    answer(late, { cmd: listingCmd, answers: "late" })
    answer(current, { cmd: listingCmd, answers: "current" })
    await expect(next).resolves.toMatchObject({ answers: "current" })
    expect(vi.getTimerCount()).toBe(0)
  })

  it("does not send a request cancelled while the session was connecting", async () => {
    const { port, sent } = openPort()
    await expect(
      port.request(
        { cmd: listingCmd },
        { timeoutMs: 1000, signal: AbortSignal.abort() },
      ),
    ).rejects.toMatchObject({ name: "AbortError" })
    expect(sent()).toEqual([])
  })

  it("reports a helper that does not answer or goes away as Passwords being unavailable", async () => {
    vi.useFakeTimers()
    const { helper, port } = openPort()
    const unanswered = port.request({ cmd: listingCmd }, { timeoutMs: 1000 })
    const timedOut = expect(unanswered).rejects.toMatchObject({
      code: "apple.unavailable",
    })
    await vi.advanceTimersByTimeAsync(1000)
    await timedOut
    const waiting = port.request({ cmd: listingCmd }, { timeoutMs: 1000 })
    helper.close("Native host has exited.")
    await expect(waiting).rejects.toMatchObject({ code: "apple.unavailable" })
  })

  it("takes a reply without a frame ID as the answer to the oldest request for it", async () => {
    const { helper, port } = openPort()
    const listing = port.request(
      { cmd: listingCmd },
      { timeoutMs: 1000, tagged: true },
    )
    helper.reply({ cmd: listingCmd, answers: "listing" })
    await expect(listing).resolves.toMatchObject({ answers: "listing" })
  })
})

describe("encrypted command activity", () => {
  async function recording(open: () => Promise<Record<string, unknown>>) {
    const native = fakeNativePort()
    const helper = new HelperSession()
    const connecting = helper.setEnabled(true)
    native.reply({ cmd: Cmd.Hello, capabilities: {} })
    await connecting
    Object.assign(helper, {
      session: { seal: async () => "private-sealed-body", open },
    })
    native.port.postMessage.mockClear()
    native.port.postMessage.mockImplementation((message: HelperMessage) => {
      native.reply({
        cmd: message.cmd,
        frameId: message.frameId,
        payload: { SMSG: "private-sealed-reply" },
      })
    })
    diagnostics.setRecording(true)
    return { helper, sent: native.port.postMessage }
  }

  it("waits for each decoded response, including listings resolved out of order, without changing native messages", async () => {
    diagnostics.configure("TRACE")
    const commands = () =>
      diagnostics.snapshot.entries.filter(
        (entry) => entry.operation === "GetLoginNamesForUrl",
      )
    const pending = Promise.withResolvers<Record<string, unknown>>()
    const decoding = Promise.withResolvers<void>()
    const open = vi
      .fn(
        async (): Promise<Record<string, unknown>> => ({
          STATUS: QueryStatus.NoResults,
          Entries: [{ USR: "private-stale" }],
        }),
      )
      .mockImplementationOnce(() => {
        decoding.resolve()
        return pending.promise
      })
    const { helper, sent } = await recording(open)
    const cmd = Cmd.GetLoginNamesForUrl
    const options = { timeoutMs: 7000, parentId: 81 }
    const first = helper.query(
      { cmd, url: "127.0.0.1" },
      { ACT: 5, URL: "private-inner.test", USR: "private-user" },
      options,
    )
    await decoding.promise
    expect(commands()).toMatchObject([
      { status: "pending", parentId: 81, params: { url: "127.0.0.1" } },
    ])
    const next = await helper.query(
      { cmd, url: "next.example.test" },
      { ACT: 5 },
      { ...options, parentId: 82 },
    )
    expect(next.STATUS).toBe(QueryStatus.NoResults)
    expect(commands()).toMatchObject([
      {
        status: "ok",
        parentId: 82,
        params: { url: "next.example.test" },
        result: { queryStatus: 3, entries: 0 },
      },
      { status: "pending", parentId: 81 },
    ])
    const reply = {
      STATUS: 0,
      Entry_3: { USR: "private-user", PWD: "private-password" },
      Entry_5: null,
      Entry_8: { USR: "private-other" },
    }
    pending.resolve(reply)
    await expect(first).resolves.toBe(reply)
    const entries = commands()
    expect(entries).toHaveLength(2)
    expect(entries[1]?.result).toStrictEqual({
      queryStatus: 0,
      entries: 2,
      listed: 3,
      logins: 2,
      invalidEntries: 1,
      emptyUsernames: 0,
      neverSavedEntries: 0,
    })
    for (const entry of entries) {
      expect(
        diagnostics.snapshot.entries.filter(
          (step) => step.parentId === entry.id,
        ),
      ).toMatchObject([
        {
          operation: "apple.reply",
          level: "TRACE",
          params: { cmd, replyMatch: "tag", pendingRequests: 0 },
        },
        {
          operation: "apple.send",
          level: "TRACE",
          params: { cmd, tagged: true, pendingRequests: 1 },
        },
      ])
    }
    expect(JSON.stringify(diagnostics.snapshot.entries)).not.toContain(
      "private-",
    )
    expect(sent.mock.calls[0]?.[0]).toStrictEqual({
      cmd,
      url: "127.0.0.1",
      tabId: 0,
      frameId: expect.any(Number),
      payload: JSON.stringify({
        QID: "CmdGetLoginNames4URL",
        SMSG: "private-sealed-body",
      }),
    })
    expect(options).toStrictEqual({ timeoutMs: 7000, parentId: 81 })
  })

  it.each([
    { STATUS: QueryStatus.InvalidSession, error: "locked", code: "locked" },
    { STATUS: 31, error: "apple.query", code: "apple.query" },
    {
      STATUS: "private-invalid",
      error: "invalidResponse",
      code: "apple.query",
    },
  ])(
    "marks a failed query once for status $STATUS",
    async ({ STATUS, error, code }) => {
      const { helper } = await recording(async () => ({
        STATUS,
        Entries: [{ USR: "private-user" }],
      }))
      await expect(
        helper.query(
          {
            cmd: Cmd.GetLoginNamesForUrl,
            url: "https://private-site.test/path",
          },
          { URL: "private-site.test" },
          { timeoutMs: 3000 },
        ),
      ).rejects.toMatchObject({ code })
      const rows = diagnostics.snapshot.entries
      expect(rows).toMatchObject([{ status: "error", error }])
      expect(rows?.[0]?.params).not.toHaveProperty("url")
      if (typeof STATUS === "number")
        expect(rows?.[0]?.result).toStrictEqual({ queryStatus: STATUS })
      else expect(rows?.[0]).not.toHaveProperty("result")
      expect(JSON.stringify(rows)).not.toContain("private-")
    },
  )

  it("records an unreadable reply as an error without copying its text or changing the session outcome", async () => {
    const { helper } = await recording(async () => {
      throw new Error("private-failure")
    })
    await expect(
      helper.query(
        { cmd: Cmd.GetPasswordForLoginName, url: "private-site.test" },
        { USR: "private-user" },
        { timeoutMs: null },
      ),
    ).rejects.toMatchObject({ code: "locked" })
    expect(helper.getState().phase).toBe("unpaired")
    expect(diagnostics.snapshot.entries).toMatchObject([
      { status: "error", error: "invalidResponse" },
    ])
    expect(JSON.stringify(diagnostics.snapshot)).not.toContain("private-")
  })

  it("keeps only bounded login labels for opted-in site listings and counts for secret reads", async () => {
    diagnostics.configure("TRACE")
    const entry = {
      USR: "fixture-user",
      sites: ["https://demo.test/private-path"],
      PWD: "private-password",
      code: "private-code",
      source: "totp",
    }
    const { helper } = await recording(async () => ({
      STATUS: QueryStatus.Success,
      Entries: [
        ...Array(26).fill(entry),
        null,
        { USR: "Passwords not saved" },
        { USR: "" },
      ],
    }))
    const request = { cmd: Cmd.GetLoginNamesForUrl, url: "demo.test" } as const
    await helper.query(
      request,
      {},
      { timeoutMs: 1000, includeLoginLabels: true },
    )
    const row = diagnostics.snapshot.entries.find((e) => e.cmd === request.cmd)
    expect(row?.matchedLogins).toHaveLength(25)
    expect(row?.matchedLogins?.[0]).toEqual({
      username: "fixture-user",
      host: "demo.test",
    })
    expect(row?.result).toMatchObject({
      listed: 29,
      logins: 27,
      neverSavedEntries: 1,
      invalidEntries: 1,
      emptyUsernames: 1,
    })
    expect(JSON.stringify(diagnostics.snapshot)).not.toContain("private-")
    diagnostics.clear()
    for (const cmd of [
      Cmd.GetPasswordForLoginName,
      Cmd.GetOneTimeCodes,
      Cmd.DidFillOneTimeCode,
    ] as const)
      await helper.query({ cmd }, {}, { timeoutMs: 1000 })
    expect(
      diagnostics.snapshot.entries.filter((e) => e.cmd).map((e) => e.result),
    ).toMatchObject([
      { authenticatorEntries: 26, codeEntries: 26 },
      { authenticatorEntries: 26 },
      { passwordEntries: 26 },
    ])
    expect(JSON.stringify(diagnostics.snapshot)).not.toMatch(
      /private-|fixture-user|demo\.test/,
    )
  })

  it("records only the numeric status for other commands and preserves raw exchange behavior", async () => {
    const response = {
      STATUS: 31,
      Entries: [{ PWD: "private-password", code: "private-code" }],
    }
    const { helper } = await recording(async () => response)
    await expect(
      helper.exchange(
        {
          cmd: Cmd.GetPasswordForLoginName,
          qid: "private-qid",
          url: "private-site.test",
        },
        { USR: "private-user" },
        { timeoutMs: 1000 },
      ),
    ).resolves.toBe(response)
    const [row] = diagnostics.snapshot.entries
    expect(row).toMatchObject({ status: "error", error: "apple.query" })
    expect(row?.params).not.toHaveProperty("url")
    expect(row?.result).toStrictEqual({ queryStatus: 31 })
    expect(JSON.stringify(row)).not.toContain("private-")
  })
})

describe("payloadOf", () => {
  it("reads a payload sent as JSON text or as an object", () => {
    const payload = { SMSG: "sealed" }
    expect(
      payloadOf({ cmd: Cmd.Handshake, payload: JSON.stringify(payload) }),
    ).toEqual(payload)
    expect(payloadOf({ cmd: Cmd.Handshake, payload })).toEqual(payload)
  })

  it("refuses a payload that is not an object as a reply it cannot read", () => {
    for (const payload of ["null", "[]", null, undefined])
      expect(() => payloadOf({ cmd: Cmd.Handshake, payload })).toThrow(
        expect.objectContaining({ code: "apple.protocol" }),
      )
  })
})
