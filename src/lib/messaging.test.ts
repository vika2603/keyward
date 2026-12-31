import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { expectErrorCode } from "@/lib/test-support"
import { createRequestClient, RequestRouter, senderKind } from "./messaging"

type Api = { "test.echo": { payload: { text: string }; result: string } }

function popupSender(): Browser.runtime.MessageSender {
  return {
    id: browser.runtime.id,
    url: browser.runtime.getURL("/popup.html"),
  }
}

/** Delivers a message as Chrome would and collects what the background answers. */
async function deliver(
  message: unknown,
  sender = popupSender(),
): Promise<unknown[]> {
  const replies: unknown[] = []
  const reply = Promise.withResolvers<void>()
  const results = await fakeBrowser.runtime.onMessage.trigger(
    message,
    sender,
    (response: unknown) => {
      replies.push(response)
      reply.resolve()
    },
  )
  // A listener that returns true answers later.
  if ((results as unknown[]).includes(true)) await reply.promise
  return replies
}

describe("RequestRouter", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    new RequestRouter<Api>(
      {
        "test.echo": { allow: ["popup"], handle: ({ text }) => String(text) },
      },
      () => "internal",
    ).listen()
  })

  it("only dispatches a request to its allowed extension views", async () => {
    const reply = await deliver(
      { keyward: 1, type: "test.echo", payload: { text: "hello" } },
      { ...popupSender(), url: browser.runtime.getURL("/options.html") },
    )
    expect(reply).toEqual([
      { ok: false, error: "Not allowed", code: "forbidden" },
    ])
  })

  it("accepts a window ID only from the packaged panel and never falls back to a different window", async () => {
    fakeBrowser.reset()
    const handle = vi.fn(() => "ok")
    new RequestRouter<Api>(
      {
        "test.echo": { allow: ["popup"], handle },
      },
      () => "internal",
    ).listen()
    const panel = {
      ...popupSender(),
      url: browser.runtime.getURL("/sidepanel.html"),
    }
    const msg = { keyward: 1, type: "test.echo", payload: { text: "test" } }
    await deliver({ ...msg, panelWindowId: 4 }, panel)
    expect(handle).toHaveBeenCalledWith(
      msg.payload,
      expect.objectContaining({ panelWindowId: 4 }),
    )
    await deliver({ ...msg, panelWindowId: 9 }, popupSender())
    expect(handle).toHaveBeenLastCalledWith(
      msg.payload,
      expect.not.objectContaining({ panelWindowId: 9 }),
    )
    for (const panelWindowId of [undefined, -1, 1.5, "4"]) {
      expect(await deliver({ ...msg, panelWindowId }, panel)).toMatchObject([
        { ok: false, code: "forbidden" },
      ])
    }
    expect(handle).toHaveBeenCalledTimes(2)
  })

  it("reports synchronous and asynchronous failures once and stops on cleanup", async () => {
    fakeBrowser.reset()
    const stop = new RequestRouter<Api>(
      {
        "test.echo": {
          allow: ["popup"],
          handle({ text }) {
            if (text === "sync") throw new Error("sync")
            return Promise.reject(new Error("async"))
          },
        },
      },
      () => "invalidInput",
    ).listen()
    for (const text of ["sync", "async"]) {
      const replies = await deliver({
        keyward: 1,
        type: "test.echo",
        payload: { text },
      })
      expect(replies).toEqual([
        { ok: false, error: text, code: "invalidInput" },
      ])
    }
    stop()
    expect(
      await deliver({ keyward: 1, type: "test.echo", payload: {} }),
    ).toEqual([])
  })

  it("passes object payloads through and normalizes missing or invalid payloads", async () => {
    for (const [payload, value] of [
      [{ text: "hello" }, "hello"],
      [null, "undefined"],
      ["hello", "undefined"],
      [7, "undefined"],
    ] as const) {
      const reply = await deliver({ keyward: 1, type: "test.echo", payload })
      expect(reply).toEqual([{ ok: true, value }])
    }
  })

  it("rejects unknown methods including inherited properties", async () => {
    for (const type of ["test.later", "constructor", "toString", "__proto__"]) {
      expect(await deliver({ keyward: 1, type, payload: null }), type).toEqual([
        { ok: false, error: "Unsupported request", code: "unsupported" },
      ])
    }
  })

  it("leaves messages of other shapes to their own listeners", async () => {
    const replies = await deliver({ keywardOffscreen: 1, text: "copied" })
    expect(replies).toEqual([])
  })
})

describe("request client", () => {
  const request = createRequestClient<Api>()
  beforeEach(() => fakeBrowser.reset())

  it("keeps overlapping replies with their callers even when they arrive out of order", async () => {
    const earlier = Promise.withResolvers<unknown>()
    const send = vi
      .spyOn(fakeBrowser.runtime, "sendMessage")
      .mockImplementationOnce(() => earlier.promise)
      .mockImplementationOnce(async () => ({ ok: true, value: "second" }))
    const first = request("test.echo", { text: "first" })
    await expect(request("test.echo", { text: "second" })).resolves.toBe(
      "second",
    )
    earlier.resolve({ ok: true, value: "first" })
    await expect(first).resolves.toBe("first")
    expect(send).toHaveBeenCalledWith({
      keyward: 1,
      type: "test.echo",
      payload: { text: "first" },
    })
  })

  it.each([
    [undefined, "noResponse"],
    [null, "noResponse"],
    [
      { ok: false, error: "Newer background", code: "later.code" },
      "later.code",
    ],
    [{ ok: true }, "internal"],
    [{ ok: false, code: 1 }, "internal"],
    [{ value: "other channel" }, "internal"],
  ] as const)(
    "handles a missing, invalid or failed reply %j",
    async (reply, code) => {
      vi.spyOn(fakeBrowser.runtime, "sendMessage").mockImplementationOnce(
        async () => reply,
      )
      await expect(
        request("test.echo", { text: "test" }),
      ).rejects.toMatchObject({ code })
    },
  )

  it("reports a request the background stopped answering as interrupted", async () => {
    vi.spyOn(fakeBrowser.runtime, "sendMessage").mockRejectedValueOnce(
      new Error(
        "A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received",
      ),
    )
    await expectErrorCode(
      request("test.echo", { text: "hello" }),
      "interrupted",
    )
  })
})

describe("senderKind", () => {
  const pageSender = (
    path: Parameters<typeof browser.runtime.getURL>[0],
  ): Browser.runtime.MessageSender => ({
    id: browser.runtime.id,
    url: browser.runtime.getURL(path),
  })

  it("tells the welcome page apart from the options page", () => {
    expect(senderKind(pageSender("/welcome.html"))).toBe("welcomePage")
    expect(senderKind(pageSender("/options.html"))).toBe("options")
  })
})

it("binds a named port only to its allowed view and releases both listeners", () => {
  fakeBrowser.reset()
  const onConnect = fakeBrowser.runtime.onConnect
  const add = vi.spyOn(onConnect, "addListener").mockImplementation(() => {})
  const remove = vi
    .spyOn(onConnect, "removeListener")
    .mockImplementation(() => {})
  try {
    const close = vi.fn()
    const connect = vi.fn(() => close)
    const stop = new RequestRouter({}, () => "internal").listen({
      test: { allow: "popup", connect },
    })
    const receive = add.mock.calls[0]?.[0]
    if (!receive) throw new Error("No port listener")
    const event = () => ({
      addListener: vi.fn(),
      removeListener: vi.fn(),
      hasListener: vi.fn(),
      hasListeners: vi.fn(),
      addRules: vi.fn(),
      getRules: vi.fn(),
      removeRules: vi.fn(),
    })
    const port = {
      name: "test",
      sender: popupSender(),
      disconnect: vi.fn(),
      postMessage: vi.fn(),
      onMessage: event(),
      onDisconnect: event(),
    }
    receive({ ...port, name: "other" })
    expect(port.disconnect).not.toHaveBeenCalled()
    receive({
      ...port,
      sender: { ...port.sender, url: browser.runtime.getURL("/options.html") },
    })
    expect(port.disconnect).toHaveBeenCalledOnce()
    expect(connect).not.toHaveBeenCalled()
    receive(port)
    expect(connect).toHaveBeenCalledExactlyOnceWith(port)
    expect(port.onDisconnect.addListener).toHaveBeenCalledExactlyOnceWith(close)
    stop()
    expect(remove).toHaveBeenCalledExactlyOnceWith(receive)
  } finally {
    vi.restoreAllMocks()
  }
})
