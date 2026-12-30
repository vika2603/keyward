import { describe, expect, it, vi } from "vitest"
import { randomBytes } from "@/lib/bytes"
import { diagnostics } from "@/lib/diagnostics"
import type {
  HelperMessage,
  HelperPortEvents,
  RequestOptions,
} from "./helper-port"
import { HelperSession, needsSetup } from "./helper-session"
import {
  Cmd,
  decodePake,
  encodePake,
  type HelperNotification,
  SecureSession,
} from "./protocol"
import { BinaryCodec } from "./srp"

/**
 * A session over a fake port. The fake helper answers the hello and the first handshake message,
 * which is enough to make it wait for a pairing code.
 */
function sessionWithFakeHelper() {
  let events: HelperPortEvents | null = null
  const port = {
    connected: false,
    connect: () => {
      port.connected = true
    },
    disconnect: () => {
      port.connected = false
    },
    post: vi.fn(),
    request: vi.fn(
      async (
        message: HelperMessage,
        _options: RequestOptions,
      ): Promise<HelperMessage> => {
        if (message.cmd === Cmd.Hello)
          return { cmd: Cmd.Hello, capabilities: {} }
        const { TID } = decodePake(JSON.parse(String(message.msg)).PAKE)
        return {
          cmd: Cmd.Handshake,
          payload: { PAKE: encodePake({ TID, MSG: 1, s: "0x01", B: "0x02" }) },
        }
      },
    ),
  }
  const helper = new HelperSession((given) => {
    events = given
    return port
  })
  const notify = (command: HelperNotification) =>
    events?.onNotification(command)
  return { helper, port, notify }
}

/** A session whose port closes at once with Chrome's `reason`, as before the helper says hello. */
function sessionWithUnreachableHelper(reason: string) {
  let events: HelperPortEvents | null = null
  const port = {
    connected: false,
    connect: () => {
      port.connected = true
    },
    disconnect: () => {
      port.connected = false
    },
    post: vi.fn(),
    request: vi.fn(async (): Promise<HelperMessage> => {
      port.connected = false
      events?.onDisconnect(reason)
      throw new Error(reason)
    }),
  }
  return new HelperSession((given) => {
    events = given
    return port
  })
}

async function waitingForCode() {
  const fake = sessionWithFakeHelper()
  await fake.helper.setEnabled(true)
  await fake.helper.startPairing(false)
  expect(fake.helper.getState().phase).toBe("awaitingCode")
  return fake
}

describe("HelperSession problems", () => {
  it.each([
    ["Specified native messaging host not found.", "notSetUp", true],
    [
      "Access to the specified native messaging host is forbidden.",
      "otherExtension",
      true,
    ],
    ["Native host has exited.", "helperStopped", false],
    ["Something else went wrong.", undefined, false],
  ])("tells %j apart", async (reason, problem, setupNeeded) => {
    const helper = sessionWithUnreachableHelper(reason)
    await helper.setEnabled(true)
    const state = helper.getState()
    expect(state).toMatchObject({ phase: "unavailable", problem })
    expect(needsSetup(state)).toBe(setupNeeded)
  })
})

describe("HelperSession capabilities", () => {
  it("uses one Hello per connection and drops its flags on disconnect", async () => {
    const { helper, port } = sessionWithFakeHelper()
    expect(helper.capabilities).toBeNull()
    port.request.mockResolvedValueOnce({
      cmd: Cmd.Hello,
      capabilities: { canFillOneTimeCodes: true, extra: "fixture" },
    })
    await helper.setEnabled(true)
    await helper.ensureConnected()
    expect(port.request).toHaveBeenCalledOnce()
    expect(helper.capabilities?.canFillCodes).toBe(true)
    expect(helper.capabilities?.raw.extra).toBe("fixture")
    helper.lock()
    expect(helper.capabilities).toBeNull()
    await helper.ensureConnected()
    expect(port.request).toHaveBeenCalledTimes(2)
    expect(helper.capabilities?.canFillCodes).toBe(false)
    expect(helper.capabilities?.raw).toEqual({})
  })

  it.each([77, "1", null])(
    "rejects an unsupported session version %j before pairing",
    async (version) => {
      const { helper, port } = sessionWithFakeHelper()
      port.request.mockResolvedValueOnce({
        cmd: Cmd.Hello,
        capabilities: { secretSessionVersion: version },
      })
      await helper.setEnabled(true)
      await expect(helper.startPairing(false)).rejects.toMatchObject({
        code: "apple.unsupported",
      })
      expect(port.request).toHaveBeenCalledOnce()
    },
  )
})

describe("HelperSession.startPairing", () => {
  it("fails the pairing with a code when the helper's reply cannot be read", async () => {
    const fake = sessionWithFakeHelper()
    fake.port.request.mockImplementation(
      async (message: HelperMessage): Promise<HelperMessage> =>
        message.cmd === Cmd.Hello
          ? { cmd: Cmd.Hello, capabilities: {} }
          : { cmd: Cmd.Handshake },
    )
    await fake.helper.setEnabled(true)
    await expect(fake.helper.startPairing(false)).rejects.toMatchObject({
      code: "apple.protocol",
    })
  })
})

describe("HelperSession.cancelPairing", () => {
  it("tells the helper to close its code window and forgets the attempt", async () => {
    const { helper, port } = await waitingForCode()
    await helper.cancelPairing()
    expect(port.post).toHaveBeenCalledWith({ cmd: Cmd.DidCancelPINPairing })
    expect(helper.getState().phase).toBe("unpaired")
  })

  it("leaves the pairing alone when a view wants the code again by then", async () => {
    const { helper, port } = await waitingForCode()
    await helper.cancelPairing(() => true)
    expect(port.post).not.toHaveBeenCalled()
    expect(helper.getState().phase).toBe("awaitingCode")
  })

  it("sends nothing while no code is awaited", async () => {
    const { helper, port } = sessionWithFakeHelper()
    await helper.setEnabled(true)
    await helper.cancelPairing()
    expect(port.post).not.toHaveBeenCalled()
    expect(helper.getState().phase).toBe("unpaired")
  })
})

describe("HelperSession.onCodesChanged", () => {
  it("passes on the helper's word that its verification codes changed", () => {
    const { helper, notify } = sessionWithFakeHelper()
    const listener = vi.fn()
    const notifications = vi.fn()
    const unsubscribe = helper.onNotification(notifications)
    helper.onCodesChanged(listener)
    notify(Cmd.ReloginNeeded)
    notify(Cmd.OneTimeCodeAvailable)
    unsubscribe()
    notify(Cmd.PasswordsDisabled)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(notifications.mock.calls).toEqual([
      [Cmd.ReloginNeeded],
      [Cmd.OneTimeCodeAvailable],
    ])
  })
})

describe("HelperSession raw requests", () => {
  it("passes only known action numbers, presence flags and frame counts to port diagnostics", async ({
    onTestFinished,
  }) => {
    const { helper, port } = sessionWithFakeHelper()
    diagnostics.setRecording(true)
    onTestFinished(() => {
      diagnostics.setRecording(false)
      diagnostics.clear()
    })
    await helper.setEnabled(true)
    Object.assign(helper, {
      session: {
        seal: async () => "fixture",
        open: async () => ({ STATUS: 0 }),
      },
    })
    const cmd = Cmd.GetOneTimeCodes
    const query = { cmd, qid: "fixture-only" }
    const options = { timeoutMs: 15000 }
    port.request.mockResolvedValue({ cmd, payload: { SMSG: "reply" } })
    await helper.exchange(
      query,
      {
        ACT: 5,
        username: "fixture-only",
        TYPE: "fixture-only",
        URL: "example.test",
        frameURLs: ["first.example.test", "second.example.test"],
      },
      options,
    )
    expect(port.request).toHaveBeenLastCalledWith(
      { cmd, payload: expect.any(String) },
      {
        ...options,
        tagged: true,
        ...{
          queryActivity: {},
          stats: { action: 5, hasUsername: true, hasUrl: true, frames: 2 },
        },
      },
    )
    await helper.exchange(
      query,
      { ACT: 1234, frameURLs: "fixture-only" },
      options,
    )
    expect(port.request).toHaveBeenLastCalledWith(
      { cmd, payload: expect.any(String) },
      {
        ...options,
        tagged: true,
        ...{
          queryActivity: {},
          stats: { hasUsername: false, hasUrl: false },
        },
      },
    )
  })

  it.each([{ url: "outer.example.test" }, {}])(
    "seals only the query body and keeps %o on the native message",
    async (outer) => {
      const { helper, port } = sessionWithFakeHelper()
      await helper.setEnabled(true)
      const session = await SecureSession.create(
        "0x01",
        new BinaryCodec(false),
        randomBytes(32),
      )
      Object.assign(helper, { session })
      const seal = vi.spyOn(session, "seal")
      vi.spyOn(session, "open").mockResolvedValue({ STATUS: 0 })
      const cmd = Cmd.GetLoginNamesForUrl
      port.request.mockResolvedValueOnce({ cmd, payload: { SMSG: "reply" } })

      await helper.exchange(
        { cmd, qid: "custom", ...outer },
        { ACT: 5, URL: "inner.example.test" },
        { timeoutMs: 15000 },
      )

      expect(port.request.mock.lastCall?.[1]).toStrictEqual({
        timeoutMs: 15000,
        tagged: true,
      })
      expect(seal.mock.calls).toStrictEqual([
        [{ ACT: 5, URL: "inner.example.test" }],
      ])
      const message = port.request.mock.lastCall?.[0]
      expect(message).toStrictEqual({
        cmd,
        ...outer,
        payload: expect.any(String),
      })
      expect(JSON.parse(String(message?.payload))).toStrictEqual({
        QID: "custom",
        SMSG: await seal.mock.results[0]?.value,
      })
      expect(JSON.stringify(message)).not.toContain("inner.example.test")
    },
  )

  it.each([
    [9, "locked"],
    [31, "apple.query"],
  ])(
    "still interprets protocol status %i for provider calls",
    async (STATUS, code) => {
      const { helper } = sessionWithFakeHelper()
      const exchange = vi
        .spyOn(helper, "exchange")
        .mockResolvedValue({ STATUS, detail: "test" })
      const request = { cmd: Cmd.GetLoginNamesForUrl, url: "example.test" }
      const body = { URL: request.url }
      await expect(
        helper.query(request, body, { timeoutMs: 15000 }),
      ).rejects.toMatchObject({ code })
      expect(exchange).toHaveBeenCalledWith(
        { ...request, qid: "CmdGetLoginNames4URL" },
        body,
        { timeoutMs: 15000 },
      )
    },
  )

  it("passes an arbitrary plain helper request to the native port", async () => {
    const fake = sessionWithFakeHelper()
    await fake.helper.setEnabled(true)
    fake.port.request.mockImplementation(async (message: HelperMessage) =>
      message.cmd === Cmd.Hello
        ? { cmd: Cmd.Hello, capabilities: {} }
        : { cmd: 77, payload: { echoed: message } },
    )

    await expect(
      fake.helper.ask(
        { cmd: 42, payload: "test-payload" },
        { replyCmd: 77, timeoutMs: 1234 },
      ),
    ).resolves.toEqual({
      cmd: 77,
      payload: { echoed: { cmd: 42, payload: "test-payload" } },
    })
    expect(fake.port.request).toHaveBeenLastCalledWith(
      { cmd: 42, payload: "test-payload" },
      { replyCmd: 77, timeoutMs: 1234, tagged: true },
    )
  })
})

it("links a pairing restart and its reconnect, keeping codes and protocol messages out of the log", async ({
  onTestFinished,
}) => {
  const { helper, port } = sessionWithFakeHelper()
  await helper.setEnabled(true)
  diagnostics.setRecording(true)
  onTestFinished(() => {
    diagnostics.setRecording(false)
    diagnostics.clear()
  })
  await helper.startPairing(true, 94)
  const [pair, connect, challenge] = diagnostics.snapshot.entries.toReversed()
  expect(pair).toMatchObject({
    operation: "helper.startPairing",
    parentId: 94,
    status: "ok",
  })
  expect(connect).toMatchObject({
    operation: "helper.connect",
    parentId: pair?.id,
    traceId: pair?.traceId,
  })
  expect(challenge).toMatchObject({
    operation: "apple.challenge",
    parentId: pair?.id,
  })
  expect(port.request.mock.calls[1]?.[1].parentId).toBe(connect?.id)
  expect(port.request.mock.calls[2]?.[1].parentId).toBe(pair?.id)
  await helper.cancelPairing()
  await expect(helper.submitCode("123456", 95)).rejects.toMatchObject({
    code: "apple.noPairing",
  })
  expect(diagnostics.snapshot.entries[0]).toMatchObject({
    operation: "helper.submitCode",
    parentId: 95,
    status: "error",
    error: "apple.noPairing",
  })
  expect(JSON.stringify(diagnostics.snapshot)).not.toMatch(
    /"123456"|PAKE|0x02|No pairing in progress/,
  )
})
