import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "wxt/utils/storage"
import { Diagnostics } from "@/lib/diagnostics"
import { logSession } from "@/lib/log-settings"
import type { Sender } from "@/lib/messaging"
import { VaultError } from "@/lib/providers/types"
import { ActivityStore } from "./activity-store"
import { ActivityMonitor } from "./diagnostics"
import { contentHandlers } from "./handlers/content"
import { menuSessions } from "./overlays"
import { fakeProviders } from "./test-support"

beforeEach(() => {
  fakeBrowser.reset()
  fakeBrowser.alarms.onAlarm.removeAllListeners()
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const active = {
  enabled: true,
  recording: true,
  level: "INFO",
  limitMb: 5,
  stop: "session",
} as const

it.each([
  ["15m", 15],
  ["1h", 60],
] as const)(
  "stops a %s recording at the original deadline even when the alarm arrives late",
  async (stop, minutes) => {
    const journal = new Diagnostics()
    const monitor = new ActivityMonitor(journal)
    const update = monitor.handlers["options.logging"].handle
    const started = await update({ enabled: true, stop })
    const deadline = Date.now() + minutes * 60_000
    expect(started.until).toBe(deadline)
    vi.setSystemTime(deadline - 1)
    expect((await update({ level: "WARN", limitMb: 2 })).until).toBe(deadline)
    journal.log("sync.fallback")
    vi.setSystemTime(deadline)
    journal.log("sync.failed")
    expect(journal.enabled).toBe(false)
    expect(journal.snapshot.entries.map((row) => row.operation)).toEqual([
      "sync.fallback",
    ])
    const [alarm] = await fakeBrowser.alarms.getAll()
    if (!alarm) throw new Error("Missing log alarm")
    await fakeBrowser.alarms.onAlarm.trigger(alarm)
    await vi.waitFor(async () =>
      expect(await logSession.getValue()).toMatchObject({
        enabled: true,
        recording: false,
      }),
    )
    await update({ enabled: false })
    const restarted = Date.now()
    const fresh = await update({ enabled: true })
    await fakeBrowser.alarms.onAlarm.trigger(alarm)
    expect(fresh.until).toBe(restarted + minutes * 60_000)
    expect(journal.enabled).toBe(true)
  },
)

it.each(["session", "manual", "15m", "1h"] as const)(
  "keeps preferences across browser sessions but carries over only manual recording (%s)",
  async (stop) => {
    const start = () =>
      new ActivityMonitor(new Diagnostics()).handlers["options.logging"].handle
    const update = start()
    await update({ enabled: true, level: "ERROR", limitMb: 10, stop })
    expect(await start()({})).toMatchObject({ enabled: true, recording: true })
    await fakeBrowser.storage.session.clear()
    const current = start()
    expect(await current({})).toMatchObject({
      enabled: stop === "manual",
      recording: stop === "manual",
      level: "ERROR",
      limitMb: 10,
      stop,
    })
    await current({ enabled: false })
    await fakeBrowser.storage.session.clear()
    expect(await start()({})).toMatchObject({
      enabled: false,
      recording: false,
      level: "ERROR",
      limitMb: 10,
      stop,
    })
  },
)

it("does not restore an expired timer or let an old log grant consent", async () => {
  await logSession.setValue({ ...active, stop: "15m", until: Date.now() - 1 })
  const journal = new Diagnostics()
  const monitor = new ActivityMonitor(journal)
  expect(await monitor.handlers["options.logging"].handle({})).toMatchObject({
    enabled: true,
    recording: false,
  })
  expect(journal.enabled).toBe(false)
  expect((await logSession.getValue())?.recording).toBe(false)
})

it("records the first request after opt-in without an options page and batches session writes", async () => {
  await logSession.setValue(active)
  const journal = new Diagnostics()
  const save = vi.spyOn(ActivityStore.prototype, "save").mockResolvedValue()
  const preference = vi.spyOn(storage, "setItem")
  const monitor = new ActivityMonitor(journal)
  for (let index = 0; index < 10; index++)
    await monitor.middleware(
      { type: "popup.state", sender: { kind: "popup" }, fields: {} },
      () => null,
    )
  expect(journal.snapshot.entries).toHaveLength(10)
  expect(journal.snapshot).toMatchObject({ limitMb: 5, recording: true })
  await vi.advanceTimersByTimeAsync(999)
  expect(save).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(save).toHaveBeenCalledOnce()
  expect(preference).not.toHaveBeenCalled()
})

it("coalesces bursts behind a slow write and sends only changed rows", async () => {
  await logSession.setValue({ ...active, level: "TRACE" })
  const journal = new Diagnostics()
  const blocked = Promise.withResolvers<void>()
  const save = vi
    .spyOn(ActivityStore.prototype, "save")
    .mockResolvedValue()
    .mockReturnValueOnce(blocked.promise)
  const monitor = new ActivityMonitor(journal)
  await monitor.handlers["options.logging"].handle({})
  const postMessage = vi.fn()
  const disconnect = monitor.connect({
    postMessage,
    onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
  } as unknown as Browser.runtime.Port)
  await vi.advanceTimersByTimeAsync(0)
  journal.log("vault.locked")
  const request = journal.begin({
    channel: "runtime",
    source: "popup",
    operation: "popup.state",
  })
  await vi.advanceTimersByTimeAsync(120)
  request?.finish({ status: "ok" })
  for (let i = 0; i < 5; i++) {
    journal.log("sync.joined")
    await vi.advanceTimersByTimeAsync(120)
  }
  expect(save).toHaveBeenCalledOnce()
  blocked.resolve()
  await vi.advanceTimersByTimeAsync(0)
  expect(save).toHaveBeenCalledTimes(2)
  expect(save.mock.calls[1]?.[0].entries).toEqual(journal.snapshot.entries)
  expect(postMessage).toHaveBeenCalledTimes(3)
  expect(
    postMessage.mock.lastCall?.[0].entries.map((row: { id: number }) => row.id),
  ).toEqual([7, 6, 5, 4, 3, 2])
  disconnect()
})

it("honors a saved stop and limit without a session and through a stale recording", async () => {
  await storage.setItem("local:logging.preferences", {
    recording: false,
    limitMb: 2,
  })
  for (const stale of [false, true]) {
    if (stale)
      await new ActivityStore().save({
        recording: true,
        entries: [],
        dropped: 0,
      })
    const journal = new Diagnostics()
    const monitor = new ActivityMonitor(journal)
    await monitor.middleware(
      { type: "popup.state", sender: { kind: "popup" }, fields: {} },
      () => null,
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(journal.snapshot).toMatchObject({
      limitMb: 2,
      recording: false,
      entries: [],
    })
  }
})

it("restores a recording before routing the first request and keeps page paths and matching totals", async () => {
  await logSession.setValue(active)
  await new ActivityStore().save({
    recording: true,
    entries: [],
    dropped: 0,
  })
  const journal = new Diagnostics()
  const monitor = new ActivityMonitor(journal)
  const response = {
    page: {
      host: "example.test",
      url: "https://private-name:private-password@example.test:8080/sign/in?private-key#private-fragment",
    },
    vaults: [
      {
        kind: "apple",
        status: "ready",
        logins: [{ username: "private-name" }],
      },
    ],
  }
  const next = vi.fn(() => response)
  await expect(
    monitor.middleware(
      {
        type: "popup.state",
        sender: { kind: "popup" },
        fields: { secret: "private-value" },
      },
      next,
    ),
  ).resolves.toBe(response)
  expect(next).toHaveBeenCalledOnce()
  expect(journal.snapshot.entries).toMatchObject([
    {
      operation: "popup.state",
      host: "example.test",
      result: {
        url: "https://example.test:8080/sign/in",
        matches: 1,
        ready: 1,
        vaults: 1,
        apple: 1,
      },
    },
    { operation: "worker.restart" },
  ])
  expect(JSON.stringify(journal.snapshot)).not.toContain("private-")
})

it("passes through an action failure while recording just its stable error code", async () => {
  const journal = new Diagnostics()
  const monitor = new ActivityMonitor(journal)
  await monitor.handlers["options.logging"].handle({ enabled: true })
  const error = new VaultError("private-error", "notFound")
  await expect(
    monitor.middleware(
      {
        type: "content.openMenu",
        sender: {
          kind: "contentScript",
          url: "http://private-user:private-password@example.test:7000/register?private-query#private-name",
        },
        fields: { username: "private-username", password: "private-value" },
      },
      () => {
        throw error
      },
    ),
  ).rejects.toBe(error)
  expect(journal.snapshot.entries).toMatchObject([
    {
      operation: "content.openMenu",
      host: "example.test",
      params: { url: "http://example.test:7000/register" },
      status: "error",
      error: "notFound",
    },
  ])
  expect(JSON.stringify(journal.snapshot)).not.toContain("private-")
})

it("dispatches directly when logging is off, including after disabling a recording", async () => {
  const monitor = new ActivityMonitor(new Diagnostics())
  const update = monitor.handlers["options.logging"].handle
  const submit = () =>
    monitor.middleware(
      {
        type: "content.submitted",
        sender: { kind: "contentScript" },
        fields: {},
      },
      () => "handled",
    )
  await update({})
  expect(submit()).toBe("handled")
  await update({ enabled: true })
  await update({ enabled: false })
  expect(submit()).toBe("handled")
})

it("does not touch history or inherit old debug consent on a fresh session", async () => {
  await storage.setItem("local:debug.activity-preferences", { recording: true })
  const loading = vi.spyOn(ActivityStore.prototype, "load")
  const saving = vi.spyOn(ActivityStore.prototype, "save")
  const journal = new Diagnostics()
  const monitor = new ActivityMonitor(journal)
  const next = vi.fn(() => "done")
  const request = monitor.middleware(
    { type: "popup.state", sender: { kind: "popup" }, fields: {} },
    next,
  )
  await vi.waitFor(() => expect(next).toHaveBeenCalledOnce())
  await vi.advanceTimersByTimeAsync(2000)
  expect(loading).not.toHaveBeenCalled()
  expect(saving).not.toHaveBeenCalled()
  await expect(request).resolves.toBe("done")
  expect(journal.snapshot.entries).toEqual([])
})

it("keeps the menu close reply null and records the serialized decision once, without a token or a second lookup", async () => {
  const journal = new Diagnostics()
  const monitor = new ActivityMonitor(journal)
  await monitor.handlers["options.logging"].handle({ enabled: true })
  const handlers = contentHandlers(fakeProviders([]).providers)
  const content = (frameId = 0) =>
    ({ kind: "contentScript", frameId, tab: { id: 5 } }) as Sender
  const opener = content()
  const options = { kind: "login" }
  const opened = (await monitor.middleware(
    { type: "content.openMenu", sender: opener, fields: options },
    () => handlers["content.openMenu"].handle(options, opener),
  )) as { token: string }
  expect(opened.token).toBeTruthy()
  const read = vi.spyOn(menuSessions, "get")
  async function close(token: string, frameId = 0) {
    const sender = content(frameId)
    const fields = { token, dismissed: true }
    const reply = await monitor.middleware(
      { type: "content.closeMenu", sender, fields },
      () => handlers["content.closeMenu"].handle(fields, sender),
    )
    expect(reply).toBeNull()
    if (!journal.enabled) expect(sender).not.toHaveProperty("menuDismissed")
  }
  await close("private-stale-menu")
  await close(opened.token, 1)
  await close(opened.token)
  await close(opened.token)
  expect(read).toHaveBeenCalledTimes(4)
  expect(await menuSessions.get(5)).toBeNull()
  const entries = journal.snapshot.entries.toReversed()
  expect(entries).toHaveLength(5)
  expect(entries[0]?.result).toMatchObject({ hasMenuToken: true })
  expect(entries.slice(1).map((row) => row.params?.hasMenuToken)).toEqual([
    true,
    true,
    true,
    true,
  ])
  expect(entries.slice(1).map((row) => row.result?.dismissed)).toEqual([
    false,
    false,
    true,
    false,
  ])
  const serialized = JSON.stringify(entries)
  expect(serialized).not.toContain(opened.token)
  expect(serialized).not.toMatch(/private-stale-menu|"token"|REDACTED/)
  journal.setRecording(false)
  await close(opened.token)
  expect(journal.snapshot.entries).toHaveLength(5)
})

it("keeps a clear between a blocked save and new activity", async () => {
  await logSession.setValue(active)
  const journal = new Diagnostics()
  const blocked = Promise.withResolvers<void>()
  const save = vi
    .spyOn(ActivityStore.prototype, "save")
    .mockResolvedValue()
    .mockReturnValueOnce(blocked.promise)
  const monitor = new ActivityMonitor(journal)
  await monitor.handlers["options.logging"].handle({})
  const addListener = vi.fn<(listener: (action: unknown) => void) => void>()
  const disconnect = monitor.connect({
    postMessage: vi.fn(),
    onMessage: { addListener, removeListener: vi.fn() },
  } as unknown as Browser.runtime.Port)
  await vi.advanceTimersByTimeAsync(0)
  journal.log("vault.locked")
  await vi.advanceTimersByTimeAsync(120)
  journal.log("sync.fallback")
  await vi.advanceTimersByTimeAsync(120)
  const receive = addListener.mock.calls[0]?.[0]
  if (!receive) throw new Error("Missing port listener")
  receive("clear")
  await vi.advanceTimersByTimeAsync(0)
  journal.log("sync.retry")
  await vi.advanceTimersByTimeAsync(120)
  blocked.resolve()
  await vi.advanceTimersByTimeAsync(0)
  expect(
    save.mock.calls.map(([snapshot]) =>
      snapshot.entries.map((row) => row.operation),
    ),
  ).toEqual([["vault.locked"], [], ["sync.retry"]])
  disconnect()
})
