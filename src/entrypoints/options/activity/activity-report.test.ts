// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { createElement } from "react"
import { expect, it, vi } from "vitest"
import type { LogEntry } from "@/lib/diagnostics"
import { ActivityPreview } from "./activity-preview"
import { activityReport, activityText, prepareReport } from "./activity-report"

const row: LogEntry = {
  id: 7,
  startedAt: 0,
  channel: "runtime",
  source: "popup",
  operation: "popup.state",
  status: "ok",
}

it("keeps report order, relationships and zero values while numbering sites locally", () => {
  const entries: LogEntry[] = [
    {
      ...row,
      host: "a.private.test",
      durationMs: 0,
      params: { passive: false },
      result: { matches: 0 },
    },
    {
      ...row,
      id: 6,
      parentId: 7,
      host: "b.private.test",
      channel: "match",
      source: "background",
      operation: "vault.match",
    },
    {
      ...row,
      id: 5,
      host: "a.private.test",
      channel: "http",
      source: "bitwarden",
      operation: "vault.sync",
      method: "GET",
      httpStatus: 503,
      error: "http",
      status: "error",
    },
    {
      ...row,
      id: 4,
      channel: "apple",
      source: "background",
      operation: "SetPasswordForLoginNameAndUrl",
      cmd: 6,
      replyCmd: 4,
    },
  ]
  const report = activityReport(entries, "1.2.3")
  const parsed = JSON.parse(report)
  expect(report).toBe(JSON.stringify(parsed, null, 2))
  expect(report).not.toContain("private.test")
  expect(parsed.version).toBe("1.2.3")
  expect(parsed.entries).toMatchObject([
    {
      id: 7,
      site: "site-1",
      operation: "popup.state",
      startedAt: "1970-01-01T00:00:00.000Z",
      durationMs: 0,
      params: { passive: false },
      result: { matches: 0 },
    },
    { id: 6, site: "site-2", operation: "vault.match", parentId: 7 },
    {
      id: 5,
      site: "site-1",
      operation: "vault.sync",
      method: "GET",
      httpStatus: 503,
      error: "http",
    },
    { id: 4, cmd: 6, replyCmd: 4, operation: "SetPasswordForLoginNameAndUrl" },
  ])
  expect(parsed.entries[3]).not.toHaveProperty("site")
  expect(
    JSON.parse(activityReport(entries.slice(1), "1.2.3")).entries[0].site,
  ).toBe("site-1")
  expect(entries[0]?.host).toBe("a.private.test")
})

it("rebuilds untrusted rows without payloads, arbitrary identifiers or nested data", () => {
  const injected = {
    ...row,
    host: "private.test",
    source: "privateToken",
    operation: "https://private.test/password?key=private",
    error: "Failed to fetch private.test",
    method: "POST private",
    url: "https://private.test",
    headers: { Authorization: "private" },
    body: { password: "private" },
    cmd: "private",
    params: {
      passive: false,
      action: 0,
      frames: Infinity,
      hasUrl: "private",
      privateKey: 1,
    },
    result: {
      matches: NaN,
      privateKey: true,
      ready: 2,
      items: { text: "private" },
      toJSON: () => "private",
    },
    toJSON: () => "private",
  } as unknown as LogEntry
  expect(JSON.parse(activityReport([injected], "1.2.3")).entries).toStrictEqual(
    [
      {
        id: 7,
        level: "INFO",
        startedAt: "1970-01-01T00:00:00.000Z",
        channel: "runtime",
        site: "site-1",
        status: "ok",
        params: { passive: false, action: 0 },
        result: { ready: 2 },
      },
    ],
  )
})

it.each([
  "private.test",
  "Bearer private",
  "privateToken",
  "popup.state\nprivate",
  "popup.state?key=private",
])("drops an unrecognized operation %s", (operation) => {
  expect(activityReport([{ ...row, operation }], "1.2.3")).not.toContain(
    "private",
  )
})

it("preserves toolbar and side panel operations in a shared report", () => {
  const operations = [
    "options.toolbarMode",
    "content.setSidePanel",
    "panel.changed",
    "content.movePanelButton",
  ]
  const entries = operations.map((operation, id) => ({ ...row, operation, id }))
  expect(JSON.parse(activityReport(entries, "1.2.3")).entries).toMatchObject(
    operations.map((operation) => ({ operation })),
  )
})

it("does not accept free-form text as the manifest version", () => {
  expect(JSON.parse(activityReport([], "https://private.test"))).toEqual({
    version: "unknown",
    entries: [],
  })
})

it("keeps local usernames and queries out of every copy, including nested lookup details", () => {
  const entries: LogEntry[] = [
    {
      ...row,
      operation: "popup.search",
      params: { query: "user-input", scope: "private-vault" },
      matchedLogins: [{ username: "fixture-user", host: "private.test" }],
    },
    {
      ...row,
      operation: "options.appleProtocol",
      params: {
        USR: "fixture-user",
        NPWD: "fixture-password",
        code: "private-code",
        token: "private-token",
      },
    },
    {
      ...row,
      operation: "options.appleSession",
      params: { kind: "state" },
      result: { phase: "unavailable", problem: "notSetUp", hasError: true },
    },
  ]
  const report = activityReport(entries, "1.2.3")
  expect(report).not.toMatch(/fixture-|private|user-input/)
  const lines = activityText(entries, "1.2.3", "en")
  expect(lines.split("\n")).toHaveLength(3)
  expect(lines).not.toMatch(/fixture-|private|user-input/)
  expect(lines).toContain("[PASSWORD]")
  expect(lines).toContain("[USERNAME]")
  expect(lines).toContain('phase="unavailable"')
  expect(JSON.parse(report).entries).toMatchObject([
    { params: { query: "[REDACTED]", scope: "[REDACTED]" } },
    {
      params: {
        USR: "[USERNAME]",
        NPWD: "[PASSWORD]",
        code: "[REDACTED]",
        token: "[REDACTED]",
      },
    },
    {
      params: { kind: "state" },
      result: { phase: "unavailable", problem: "notSetUp", hasError: true },
    },
  ])
})

it("reports completeness without copying filter text or other context fields", () => {
  const context = {
    total: 5,
    dropped: 0,
    memoryOnly: false,
    paused: true,
    query: "private search",
    filtered: false,
    toJSON: () => "private",
  }
  const report = JSON.parse(activityReport([row], "1.2.3", context))
  expect(report.context).toStrictEqual({
    total: 5,
    dropped: 0,
    memoryOnly: false,
    paused: true,
    filtered: true,
  })
  expect(prepareReport([row], "1.2.3")).not.toHaveProperty("context")
  expect(JSON.parse(activityReport([row], "1.2.3"))).not.toHaveProperty(
    "context",
  )
})

it("pages a frozen report and copies all rows in the selected format", async ({
  onTestFinished,
}) => {
  onTestFinished(cleanup)
  const params = { query: "private search", passive: false }
  const entries = Array.from({ length: 101 }, (_, i) => ({
    ...row,
    id: i + 1,
    host: i === 100 ? "last.private.test" : "first.private.test",
    params,
  }))
  const context = { total: 101, dropped: 7, memoryOnly: true, paused: false }
  const report = prepareReport(entries, "1.2.3", context)
  const copy = vi.fn(async (_value: string) => {})
  const preview = (snapshot?: typeof report) =>
    createElement(ActivityPreview, {
      report: snapshot,
      onClose: vi.fn(),
      copy,
    })
  const view = render(preview(report))
  await screen.findByRole("dialog")
  const content = () =>
    screen.getByRole("dialog").querySelector("pre")?.textContent ?? ""
  expect(JSON.parse(content()).entries).toHaveLength(100)
  expect(screen.getByText("1–100 / 101")).toBeDefined()
  entries.push({
    ...row,
    id: 102,
    host: "later.private.test",
    params,
  })
  params.passive = true
  context.total = 102
  fireEvent.click(screen.getByRole("button", { name: "Next page" }))
  expect(JSON.parse(content())).toMatchObject({
    entries: [{ id: 101, site: "site-2", params: { passive: false } }],
    context: {
      total: 101,
      dropped: 7,
      memoryOnly: true,
      paused: false,
      filtered: false,
    },
  })
  fireEvent.click(screen.getByRole("button", { name: "Copy report" }))
  expect(copy).toHaveBeenLastCalledWith(JSON.stringify(report, null, 2))
  fireEvent.click(screen.getByText("Text"))
  expect(content()).toContain("site-2")
  expect(content().split("\n")).toHaveLength(1)
  expect(screen.getByText("101–101 / 101")).toBeDefined()
  fireEvent.click(screen.getByRole("button", { name: "Copy log" }))
  const lines = copy.mock.lastCall?.[0].split("\n") ?? []
  expect(lines).toHaveLength(101)
  expect(lines[0]).toContain("site-1")
  expect(lines[100]).toBe(content())
  expect(JSON.stringify(copy.mock.calls)).not.toMatch(/private|late/)
  view.rerender(preview())
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  view.rerender(preview(report))
  await screen.findByRole("dialog")
  expect(JSON.parse(content()).entries).toHaveLength(100)
})

it("preserves internal span names and numeric results but excludes local account data", () => {
  const entries: LogEntry[] = [
    {
      ...row,
      channel: "worker",
      source: "bitwarden",
      operation: "auth.signIn",
      result: {
        requiresSecondStep: true,
        password: "private-master",
        username: "private-user",
      },
    },
    {
      ...row,
      id: 8,
      parentId: row.id,
      channel: "worker",
      source: "bitwarden",
      operation: "cache.open",
      result: { cacheHit: false },
    },
  ]
  const report = activityReport(entries, "1.2.3")
  expect(JSON.parse(report).entries).toMatchObject([
    {
      operation: "auth.signIn",
      level: "TRACE",
      result: { requiresSecondStep: true },
    },
    {
      operation: "cache.open",
      level: "TRACE",
      parentId: row.id,
      result: { cacheHit: false },
    },
  ])
  expect(report).not.toContain("private-")
  const text = activityText(entries, "1.2.3", "zh-CN")
  expect(text).toContain("主密码登录")
  expect(text).toContain("打开密码库快照")
  expect(text).not.toContain("private-")
})
