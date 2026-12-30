import { describe, expect, it } from "vitest"
import {
  activityReport,
  activityText,
} from "@/entrypoints/options/activity/activity-report"
import {
  Diagnostics,
  MAX_ENTRIES,
  MEBIBYTE,
  requestActivity,
  summarizeReply,
} from "./diagnostics"

const activity = {
  channel: "http",
  source: "bitwarden",
  operation: "vault.sync",
} as const

describe("Diagnostics", () => {
  it.each([
    [
      "TRACE",
      ["error", "warning", "ok", "passive", "debug", "submission.wait"],
    ],
    ["DEBUG", ["error", "warning", "ok", "debug"]],
    ["INFO", ["error", "warning", "ok"]],
    ["WARN", ["error", "warning"]],
    ["ERROR", ["error"]],
  ] as const)(
    "admits only %s and higher at the point of collection",
    (level, expected) => {
      const journal = new Diagnostics()
      journal.configure(level)
      journal.setRecording(true)
      journal.log("submission.wait", { timeoutMs: 1200 })
      journal.event({ ...activity, operation: "debug", level: "DEBUG" })
      journal
        .begin({ ...activity, operation: "passive", params: { passive: true } })
        ?.finish({ status: "ok" })
      const ok = journal.begin({ ...activity, operation: "ok" })
      const warning = journal.begin({ ...activity, operation: "warning" })
      const failed = journal.begin({
        ...activity,
        operation: "error",
        params: { passive: true },
      })
      expect(
        journal.snapshot.entries.some((row) => row.status === "pending"),
      ).toBe(level === "TRACE")
      failed?.finish({ status: "error", error: "network" })
      warning?.finish({ status: "ok", result: { invalidEntries: 1 } })
      ok?.finish({ status: "ok" })
      expect(journal.snapshot.entries.map((row) => row.operation)).toEqual(
        expected,
      )
      expect(journal.snapshot.bytesUsed).toBe(
        journal.snapshot.entries.reduce(
          (sum, row) =>
            sum + new TextEncoder().encode(JSON.stringify(row)).length,
          0,
        ),
      )
    },
  )

  it("discards an unfinished request below the threshold on stop, clear or deadline", () => {
    const journal = new Diagnostics()
    journal.configure("WARN")
    journal.setRecording(true)
    const a = journal.begin(activity)
    journal.setRecording(false)
    journal.setRecording(true)
    const b = journal.begin(activity)
    journal.clear()
    a?.finish({ status: "error" })
    b?.finish({ status: "error" })
    const c = journal.begin(activity)
    journal.configure("WARN", Date.now() - 1)
    c?.finish({ status: "error" })
    expect(journal.snapshot).toMatchObject({
      recording: false,
      entries: [],
      bytesUsed: 0,
    })
  })

  it("starts disabled and lets operations run without keeping a trace", async () => {
    const journal = new Diagnostics()
    expect(journal.begin(activity)).toBeUndefined()
    journal.event(activity)
    journal.begin(requestActivity("search", "popup", { query: "sample" }))
    await expect(journal.track(activity, async () => 42)).resolves.toBe(42)
    expect(journal.snapshot).toEqual({
      recording: false,
      limitMb: 5,
      bytesUsed: 0,
      entries: [],
      dropped: 0,
    })
  })

  it("finishes overlapping requests in reverse order without moving rows or changing events", () => {
    const journal = new Diagnostics()
    journal.setRecording(true)
    const first = journal.begin(activity)
    journal.event({
      channel: "worker",
      source: "background",
      operation: "ready",
    })
    const second = journal.begin(activity)
    expect(journal.snapshot.entries.map(({ status }) => status)).toEqual([
      "pending",
      "event",
      "pending",
    ])
    second?.finish({ status: "error", httpStatus: 503, error: "http" })
    first?.finish({ status: "ok", httpStatus: 200 })
    expect(journal.snapshot.entries).toMatchObject([
      {
        id: second?.id,
        status: "error",
        httpStatus: 503,
        durationMs: expect.any(Number),
      },
      { status: "event", operation: "ready" },
      {
        id: first?.id,
        status: "ok",
        httpStatus: 200,
        durationMs: expect.any(Number),
      },
    ])
  })

  it("freezes pending entries on stop while returning the original operation result", async () => {
    const journal = new Diagnostics()
    journal.setRecording(true)
    const pending = Promise.withResolvers<object>()
    const operation = journal.track(activity, () => pending.promise)
    journal.setRecording(false)
    const stopped = journal.snapshot
    expect(stopped.entries).toMatchObject([{ status: "stopped" }])
    journal.setRecording(true)
    const result = { sample: true }
    pending.resolve(result)
    await expect(operation).resolves.toBe(result)
    expect(journal.snapshot.entries).toEqual(stopped.entries)
  })

  it("never restores a cleared or evicted row when its request finishes late", () => {
    const journal = new Diagnostics()
    journal.setRecording(true)
    const evicted = journal.begin(activity)
    for (let index = 0; index < MAX_ENTRIES; index++) journal.event(activity)
    evicted?.finish({ status: "ok" })
    expect(journal.snapshot.dropped).toBe(1)
    expect(journal.snapshot.entries).toHaveLength(MAX_ENTRIES)
    expect(
      journal.snapshot.entries.every(({ status }) => status === "event"),
    ).toBe(true)
    const cleared = journal.begin(activity)
    journal.clear()
    const current = journal.begin(activity)
    cleared?.finish({ status: "error", error: "failed" })
    expect(journal.snapshot).toMatchObject({
      recording: true,
      dropped: 0,
      entries: [{ id: current?.id, status: "pending" }],
    })
  })

  it("only evicts retained rows when an outcome qualifies at capacity", () => {
    const journal = new Diagnostics()
    journal.configure("ERROR")
    journal.setRecording(true)
    for (let i = 0; i < MAX_ENTRIES; i++)
      journal.event({ ...activity, level: "ERROR" })
    const full = journal.snapshot
    const late = journal.begin(activity)
    journal.begin(activity)?.finish({ status: "ok" })
    const waiting = journal.snapshot
    expect(waiting.entries).toHaveLength(MAX_ENTRIES)
    expect(waiting.entries.at(-1)?.id).toBe(1)
    expect(waiting.bytesUsed).toBe(full.bytesUsed)
    expect(waiting.dropped).toBe(0)

    journal.begin(activity)?.finish({ status: "error" })
    late?.finish({ status: "error" })
    const next = journal.snapshot
    expect(next.dropped).toBe(2)
    expect(next.entries).toHaveLength(MAX_ENTRIES)
    expect(next.entries.at(-1)?.id).toBe(3)
    expect(next.entries[1]?.id).toBe(late?.id)
  })

  it("measures UTF-8 on replacement, trims oldest first and ignores late replies", () => {
    const journal = new Diagnostics()
    journal.setRecording(true)
    const row = { ...activity, host: "测".repeat(150_000) }
    const pending = journal.begin(row)
    journal.event(row)
    const last = journal.begin(row)
    const measure = () =>
      journal.snapshot.entries.reduce(
        (sum, entry) =>
          sum + new TextEncoder().encode(JSON.stringify(entry)).length,
        0,
      )
    expect(journal.snapshot.bytesUsed).toBe(measure())
    journal.setLimit(1)
    expect(journal.snapshot.bytesUsed).toBeLessThan(MEBIBYTE)
    expect(journal.snapshot.dropped).toBe(1)
    pending?.finish({ status: "ok" })
    expect(journal.snapshot.entries.map((entry) => entry.id)).toEqual([3, 2])
    last?.finish({ status: "ok", host: "测".repeat(220_000) })
    expect(journal.snapshot.entries.map((entry) => entry.id)).toEqual([3])
    expect(journal.snapshot.bytesUsed).toBe(measure())
    journal.setLimit(10)
    expect(journal.snapshot.dropped).toBe(2)
    journal.begin(activity)
    journal.setRecording(false)
    expect(journal.snapshot.bytesUsed).toBe(measure())
    journal.clear()
    expect(journal.snapshot).toMatchObject({
      limitMb: 10,
      bytesUsed: 0,
      dropped: 0,
    })
  })

  it("marks only unfinished requests as interrupted on worker restart", () => {
    const previous = new Diagnostics()
    previous.setRecording(true)
    const done = previous.begin(activity)
    done?.finish({ status: "ok" })
    const pending = previous.begin(activity)
    const restored = new Diagnostics()
    restored.restore(previous.snapshot)
    expect(restored.snapshot).toMatchObject({
      recording: true,
      entries: [
        { operation: "worker.restart", status: "event" },
        { id: pending?.id, status: "error", error: "interrupted" },
        { id: done?.id, status: "ok" },
      ],
    })
    expect(new Set(restored.snapshot.entries.map(({ id }) => id)).size).toBe(3)
  })

  it("keeps only allowed flags and the protocol timeout, never raw input", () => {
    const journal = new Diagnostics()
    journal.setRecording(true)
    const payload = {
      query: "private-query",
      scope: "",
      passive: false,
      pageOnly: true,
      statusOnly: "private-value",
      timeoutMs: 900,
      headers: { Authorization: "private-header" },
      body: { "private-field": "private-body" },
      url: "https://private-id:private-secret@local.test:8443/login?private-query#private-anchor",
    }
    journal.begin(requestActivity("search", "popup", payload))
    journal.begin(requestActivity("options.appleProtocol", "options", payload))
    const flags = {
      query: "[REDACTED]",
      scope: "",
      url: "[REDACTED]",
      hasQuery: true,
      hasScope: false,
      passive: false,
      pageOnly: true,
    }
    expect(journal.snapshot.entries.map(({ params }) => params)).toStrictEqual([
      {
        ...flags,
        url: "https://local.test:8443/login",
        timeoutMs: 900,
        hasBody: true,
        fieldCount: 1,
      },
      flags,
    ])
    expect(JSON.stringify(journal.snapshot)).not.toContain("private-")
  })
})

it("retains local web addresses only while recording and strips all of them from shared reports and lines", () => {
  const journal = new Diagnostics()
  const url =
    "https://private-user:private-password@signin.example.test:8443/account/visible-path?private-query#private-fragment"
  journal.begin(requestActivity("content.ready", "contentScript", {}, url, 0))
  expect(journal.snapshot.entries).toEqual([])
  journal.setRecording(true)
  journal
    .begin(requestActivity("content.ready", "contentScript", {}, url, 0))
    ?.finish({ status: "ok" })
  journal
    .begin(
      requestActivity(
        "popup.state",
        "popup",
        {},
        "chrome-extension://private-id/popup.html",
      ),
    )
    ?.finish({
      status: "ok",
      ...summarizeReply("popup.state", { page: { url }, vaults: [] }),
    })
  journal
    .begin(
      requestActivity("options.appleProtocol", "options", {
        url: "outer.example.test",
        body: { URL: url, NURL: "other.example.test:443/visible-path" },
      }),
    )
    ?.finish({ status: "ok" })
  journal
    .begin(requestActivity("popup.loginHint", "popup", { origin: url }))
    ?.finish({ status: "ok" })
  const { entries } = journal.snapshot
  expect(entries).toMatchObject([
    { params: { origin: "https://signin.example.test:8443" } },
    {
      params: {
        url: "outer.example.test",
        URL: "https://signin.example.test:8443/account/visible-path",
        NURL: "other.example.test:443/visible-path",
      },
    },
    {
      host: "signin.example.test",
      result: { url: "https://signin.example.test:8443/account/visible-path" },
    },
    {
      host: "signin.example.test",
      params: {
        url: "https://signin.example.test:8443/account/visible-path",
        isTopFrame: true,
      },
    },
  ])
  expect(JSON.stringify(entries)).not.toContain("private-")
  for (const report of [
    activityReport(entries, "1.2.3"),
    activityText(entries, "1.2.3", "en"),
  ]) {
    expect(report).not.toMatch(
      /private-|visible-path|example\.test|8443|https:\/\//,
    )
    expect(report).toContain("site-1")
    expect(report).toContain("[REDACTED]")
  }
})

it("accepts host labels only for known site results and ignores path or credentials in host-only fields", () => {
  expect(summarizeReply("generator.host", "accounts.example.test").host).toBe(
    "accounts.example.test",
  )
  expect(
    summarizeReply("popup.pageLink", {
      pageHost: "page.example.test",
      loginHost: "other.example.test",
    }).host,
  ).toBe("page.example.test")
  expect(
    summarizeReply("other", { host: "unrelated.example.test" }).host,
  ).toBeUndefined()
  for (const host of [
    "private-user@site.test",
    "site.test/private-path",
    "site.test?private-query",
    "https://site.test#private-fragment",
  ]) {
    expect(
      summarizeReply("popup.state", { page: { host }, vaults: [] }).host,
    ).toBeUndefined()
    expect(
      summarizeReply("menu.state", { host, vaults: [] }).host,
    ).toBeUndefined()
  }
})

it("projects only registered event fields when writing and exporting", () => {
  const journal = new Diagnostics()
  journal.setRecording(true)
  const data = {
    parentId: 10,
    ready: 1,
    vaults: 2,
    password: "private-credential",
    username: "private-name",
  }
  journal.log("save.vaults", data)
  const entry = journal.snapshot.entries[0]
  expect(entry?.params).toStrictEqual({ ready: 1, vaults: 2 })
  if (!entry) throw new Error("Missing event")
  expect(JSON.stringify(entry)).not.toContain("private-")
  const report = activityReport(
    [{ ...entry, params: { ...data, hasError: true } }],
    "1",
  )
  expect(JSON.parse(report).entries[0].params).toStrictEqual({
    ready: 1,
    vaults: 2,
  })
  expect(report).not.toMatch(/private-|\.ts ·/)
})

it("limits diagnostic fill replies to known outcomes even with extra untrusted fields", () => {
  expect(
    summarizeReply("fill", {
      filled: false,
      fillOutcome: "noAnchor",
      username: "private-user",
      token: "private-token",
    }),
  ).toStrictEqual({ result: { booleanResult: false, fillOutcome: "noAnchor" } })
  expect(
    summarizeReply("fill", { filled: true, fillOutcome: "private-value" }),
  ).toEqual({ result: { booleanResult: true } })
})

it("keeps probe failures at DEBUG and includes normal probes only at TRACE", () => {
  const journal = new Diagnostics()
  journal.setRecording(true)
  journal.configure("DEBUG")
  const probe = {
    channel: "page",
    source: "background",
    operation: "fieldInfo",
  } as const
  journal.begin(probe)?.finish({ status: "ok" })
  journal.begin(probe)?.finish({ status: "error", error: "failed" })
  journal.log("submission.wait", { timeoutMs: 1200 })
  journal.log("save.vaults", { vaults: 2, ready: 1 })
  expect(journal.snapshot.entries.map((entry) => entry.operation)).toEqual([
    "save.vaults",
    "fieldInfo",
  ])
  journal.configure("TRACE")
  journal.begin(probe)?.finish({ status: "ok" })
  const report = JSON.parse(activityReport(journal.snapshot.entries, "1"))
  expect(report.entries.map((entry: { level: string }) => entry.level)).toEqual(
    ["TRACE", "DEBUG", "ERROR"],
  )
})

it("links concurrent OpenTelemetry requests, methods and events without sharing their identifiers", async () => {
  const journal = new Diagnostics()
  journal.setRecording(true)
  const first = journal.begin(activity)
  const other = journal.begin(activity)
  const child = async (parentId?: number) =>
    journal.withSpan(
      { ...activity, parentId },
      async (context) => {
        await Promise.resolve()
        context?.detail?.log("apple.verify")
        return "private-result"
      },
      () => ({ result: { items: 1 } }),
    )
  await Promise.all([child(first?.id), child(other?.id)])
  first?.finish({ status: "ok" })
  other?.finish({ status: "ok" })
  const rows = journal.snapshot.entries
  const [one, two] = [first, other].map((call) =>
    rows.find((row) => row.id === call?.id),
  )
  expect(one?.traceId).toMatch(/^[a-f0-9]{32}$/)
  expect(two?.traceId).not.toEqual(one?.traceId)
  for (const row of [one, two]) {
    const method = rows.find((item) => item.parentId === row?.id)
    expect(row?.spanId).toMatch(/^[a-f0-9]{16}$/)
    expect(method?.spanId).not.toEqual(row?.spanId)
    expect(method?.traceId).toBe(row?.traceId)
    expect(rows.find((item) => item.parentId === method?.id)?.traceId).toBe(
      row?.traceId,
    )
  }
  expect(JSON.stringify(rows)).not.toContain("private-result")
  expect(activityReport(rows, "1")).not.toMatch(/traceId|spanId/)
})
