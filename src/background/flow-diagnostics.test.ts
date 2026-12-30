import { afterEach, beforeEach, expect, it, vi } from "vitest"
import {
  activityReport,
  activityText,
} from "@/entrypoints/options/activity/activity-report"
import { diagnostics } from "@/lib/diagnostics"
import { VaultError } from "@/lib/providers/types"
import { updateSettings } from "@/lib/settings"
import { contentConfig, fillLogin } from "./autofill"
import { promptSessions } from "./overlays"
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
  diagnostics.clear()
  vi.useRealTimers()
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
