import { afterEach, beforeEach, expect, it, vi } from "vitest"
import {
  activityReport,
  activityText,
} from "@/entrypoints/options/activity/activity-report"
import { diagnostics } from "@/lib/diagnostics"
import { VaultError } from "@/lib/providers/types"
import { updateSettings } from "@/lib/settings"
import { contentConfig, fillLogin } from "./autofill"
import { popupLoginHandlers } from "./handlers/popup-logins"
import { promptSessions } from "./overlays"
import { Providers } from "./providers"
import { confirmPrompt, onSubmitted } from "./save-prompt"
import { NO_REQUEST_TIMEOUT_MS, SubmissionGate } from "./submission-gate"
import {
  accountVault,
  appleVault,
  fakeProviders,
  pageModule,
  resetBackground,
  setFrame,
  siteEntry,
} from "./test-support"

vi.mock("./page", async () => (await import("./test-support")).pageModule)
const tab = 7
const login = { username: "private-user", password: "private-password" }
const page = new URL("https://accounts.example.com/login?private-query")
beforeEach(() => {
  resetBackground()
  setFrame(tab, 0, page.href)
  diagnostics.setRecording(true)
})
afterEach(() => {
  diagnostics.setRecording(false)
  diagnostics.configure("TRACE")
  diagnostics.clear()
  vi.useRealTimers()
})

it("links parallel lookups to a single page match even if one provider fails", async () => {
  const { providers } = fakeProviders([
    { info: accountVault },
    { info: appleVault },
  ])
  const account = providers.providerOf(accountVault.id)
  vi.spyOn(account, "logins").mockRejectedValueOnce(
    new VaultError("private-reason", "network"),
  )
  const live = new Providers([account, providers.providerOf(appleVault.id)])
  await expect(live.loginsForPage(page, undefined, 81)).resolves.toMatchObject([
    { errorCode: "network" },
    { kind: "apple", logins: [] },
  ])
  const entries = diagnostics.snapshot.entries
  expect(entries).toHaveLength(3)
  const parent = entries.find((entry) => entry.operation === "vault.match")
  expect(parent).toMatchObject({
    parentId: 81,
    status: "error",
    traceId: expect.any(String),
    result: { queried: 2, failed: 1 },
  })
  expect(new Set(entries.map((entry) => entry.spanId)).size).toBe(3)
  for (const child of entries.filter((entry) => entry !== parent)) {
    expect(child).toMatchObject({
      operation: "vault.lookup",
      parentId: parent?.id,
      traceId: parent?.traceId,
      status: child.source === "bitwarden" ? "error" : "ok",
    })
  }
  expect(JSON.stringify(entries)).not.toContain("private-")
})

it.each(["INFO", "TRACE"] as const)(
  "keeps popup values out of %s and limits read summaries to TRACE",
  async (level) => {
    diagnostics.configure(level)
    const code = { code: "private-code" }
    const { providers, calls } = fakeProviders([
      { info: accountVault, credential: login, code },
    ])
    const handlers = popupLoginHandlers(providers)
    const input = { vaultId: accountVault.id, loginId: "private-login" }
    const sender = { kind: "popup", activityId: 42 } as const
    await expect(
      handlers["popup.revealPassword"].handle(input, sender),
    ).resolves.toEqual({ password: login.password })
    await expect(
      handlers["popup.oneTimeCode"].handle(input, sender),
    ).resolves.toBe(code)
    const entries = diagnostics.snapshot.entries
    const args = [input.vaultId, input.loginId, null]
    const traceOf = (index: number) =>
      expect.objectContaining({
        id: entries[index]?.id,
        detail: expect.any(Object),
      })
    expect(calls.credential.mock.calls).toStrictEqual([
      level === "TRACE" ? [...args, traceOf(1)] : args,
    ])
    expect(calls.oneTimeCode.mock.calls).toStrictEqual([
      level === "TRACE" ? [...args, undefined, traceOf(0)] : args,
    ])
    expect(entries).toMatchObject([
      { operation: "vault.readCode", parentId: 42 },
      { operation: "vault.readCredential", parentId: 42 },
    ])
    expect(entries.map((row) => row.result)).toEqual(
      level === "TRACE"
        ? [
            { hasCode: true },
            { hasUsername: true, hasPassword: true, customFields: 0 },
          ]
        : [undefined, undefined],
    )
    expect(JSON.stringify(entries)).not.toContain("private-")
  },
)

it("passes the Apple helper a per-read TRACE context without shifting the optional frame", async () => {
  const { providers, calls } = fakeProviders([
    { info: appleVault, code: { code: "private-code" } },
  ])
  const read = popupLoginHandlers(providers)["popup.oneTimeCode"].handle
  const input = { vaultId: appleVault.id, loginId: "private-item" }
  diagnostics.configure("INFO")
  await read(input, { kind: "popup", activityId: 42 })
  diagnostics.configure("TRACE")
  await read(input, { kind: "popup", activityId: 43 })
  const [latest] = diagnostics.snapshot.entries
  expect(latest).toMatchObject({ operation: "vault.readCode", parentId: 43 })
  expect(calls.oneTimeCode.mock.calls).toStrictEqual([
    [input.vaultId, input.loginId, null],
    [
      input.vaultId,
      input.loginId,
      null,
      undefined,
      expect.objectContaining({
        id: latest?.id,
        detail: expect.any(Object),
      }),
    ],
  ])
  expect(JSON.stringify(diagnostics.snapshot)).not.toContain("private-")
})

it("distinguishes disabled frame rules, an excluded vault and an unsuccessful delivery", async () => {
  const { providers } = fakeProviders([
    { info: accountVault, credential: login },
  ])
  await updateSettings({ sites: [siteEntry({ enabled: false })] })
  expect((await contentConfig(providers, tab, 0, undefined, 11)).active).toBe(
    false,
  )
  await updateSettings({
    sites: [siteEntry({ enabled: true, vaults: ["apple"] })],
  })
  expect((await contentConfig(providers, tab, 0, undefined, 12)).active).toBe(
    false,
  )
  pageModule.sendToDocument.mockResolvedValueOnce(false)
  await expect(
    fillLogin(providers, tab, 0, accountVault.id, "private-id", {
      parentId: 13,
    }),
  ).resolves.toBe(false)
  expect(diagnostics.snapshot.entries.toReversed()).toMatchObject([
    { operation: "frame.siteDisabled", parentId: 11 },
    {
      operation: "frame.noVault",
      parentId: 12,
      params: { configured: 1, excluded: 1 },
    },
    {
      operation: "fill.target",
      level: "TRACE",
      parentId: 13,
      params: { https: true, isTopFrame: true },
    },
    {
      operation: "vault.readCredential",
      result: { hasUsername: true, hasPassword: true, customFields: 0 },
      source: "bitwarden",
      parentId: 13,
      status: "ok",
    },
    { operation: "fill.deliver", parentId: 13 },
    { operation: "fill.declined", parentId: 13, level: "WARN" },
  ])
  expect(JSON.stringify(diagnostics.snapshot)).not.toContain("private-")
})

it("does not read a password for a username-only step and reports only the failing provider code", async () => {
  const { providers, calls } = fakeProviders([
    { info: appleVault, credential: login, username: login.username },
  ])
  pageModule.sendToDocument.mockResolvedValueOnce(false)
  await fillLogin(providers, tab, 0, appleVault.id, "private-id", {
    parentId: 11,
  })
  expect(calls.credential).not.toHaveBeenCalled()
  expect(diagnostics.snapshot.entries).toContainEqual(
    expect.objectContaining({ operation: "fill.usernameOnly", parentId: 11 }),
  )
  const failure = new VaultError("private-reason", "locked")
  calls.credential.mockRejectedValueOnce(failure)
  await expect(
    fillLogin(providers, tab, 0, appleVault.id, "private-id", { parentId: 12 }),
  ).rejects.toBe(failure)
  expect(diagnostics.snapshot.entries[0]).toMatchObject({
    operation: "vault.readCredential",
    parentId: 12,
    status: "error",
    error: "locked",
  })
  expect(JSON.stringify(diagnostics.snapshot)).not.toContain("private-")
})

it("records why delayed submissions end and ignores decisions from a cleared recording", async () => {
  vi.useFakeTimers()
  const ready = vi.fn(async () => {
    throw new VaultError("private-exception", "network")
  })
  const gate = new SubmissionGate(ready)
  await gate.submit(tab, 0, login, page, 10)
  diagnostics.clear()
  await vi.advanceTimersByTimeAsync(NO_REQUEST_TIMEOUT_MS)
  expect(ready).toHaveBeenCalledOnce()
  expect(diagnostics.snapshot.entries).toEqual([])
  await gate.submit(tab, 0, login, page, 11)
  gate.onCompleted({
    tabId: tab,
    type: "xmlhttprequest",
    url: page.href,
    method: "POST",
    statusCode: 403,
  })
  await gate.submit(tab, 0, login, page, 12)
  await vi.advanceTimersByTimeAsync(NO_REQUEST_TIMEOUT_MS)
  expect(diagnostics.snapshot.entries.toReversed()).toMatchObject([
    { operation: "submission.wait", parentId: 11 },
    {
      operation: "submission.http",
      parentId: 11,
      httpStatus: 403,
      level: "WARN",
    },
    { operation: "submission.wait", parentId: 12 },
    { operation: "submission.noRequest", parentId: 12 },
    {
      operation: "submission.failed",
      parentId: 12,
      error: "network",
      level: "ERROR",
    },
  ])
  expect(JSON.stringify(diagnostics.snapshot)).not.toContain("private-")
})

it.each([
  [true, "save.unchanged"],
  [undefined, "save.unverified"],
] as const)(
  "distinguishes existing logins with comparison %s",
  async (samePassword, operation) => {
    const { providers } = fakeProviders([
      { info: appleVault, existing: { loginId: "private-id", samePassword } },
    ])
    await onSubmitted(providers, tab, 0, login, page, diagnostics.context(71))
    expect(diagnostics.snapshot.entries[0]).toMatchObject({
      operation,
      parentId: 71,
    })
    expect(await promptSessions.get(tab)).toBeNull()
  },
)

it("keeps a partial save and retry diagnosable in redacted reports", async () => {
  const { providers, calls } = fakeProviders([
    { info: accountVault },
    { info: appleVault },
  ])
  await onSubmitted(
    providers,
    tab,
    0,
    login,
    page,
    diagnostics.context(10, page.hostname),
  )
  const initial = await promptSessions.get(tab)
  if (!initial) throw new Error("Missing prompt")
  const choices = {
    name: "private-label",
    folderId: null,
    targetIds: [accountVault.id, appleVault.id],
  }
  const failure = new VaultError("private-failure", "apple.notSaved")
  calls.save.mockResolvedValueOnce(undefined).mockRejectedValueOnce(failure)
  await expect(
    confirmPrompt(providers, initial, null, choices, 11),
  ).rejects.toBe(failure)
  const retry = await promptSessions.get(tab)
  if (!retry) throw new Error("Missing retry")
  await confirmPrompt(providers, retry, null, choices, 12)
  const entries = diagnostics.snapshot.entries.toReversed()
  expect(entries).toMatchObject([
    { operation: "save.vaults", parentId: 10 },
    { operation: "save.offer", params: { mode: "save" }, parentId: 10 },
    {
      operation: "vault.saveLogin",
      source: "bitwarden",
      status: "ok",
      parentId: 11,
    },
    {
      operation: "vault.saveLogin",
      source: "apple",
      error: "apple.notSaved",
      parentId: 11,
    },
    {
      operation: "save.partial",
      params: { vaults: 2, items: 1 },
      parentId: 11,
    },
    { operation: "save.skipWritten", params: { vaults: 1 }, parentId: 12 },
    {
      operation: "vault.saveLogin",
      source: "apple",
      status: "ok",
      parentId: 12,
    },
  ])
  expect(JSON.stringify(entries)).not.toContain("private-")
  for (const report of [
    activityReport(entries, "1"),
    activityText(entries, "1", "zh-CN"),
  ]) {
    expect(report).toContain("save.partial")
    expect(report).toContain("apple.notSaved")
    expect(report).not.toMatch(/private-|example\.com|\.ts ·/)
  }
})
