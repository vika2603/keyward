import { readFile } from "node:fs/promises"
import type { Page } from "playwright-core"
import { expect, it } from "vitest"
import { enableLogging } from "./enable-logging"
import {
  clickOverlay,
  type ExtensionHarness,
  launchExtension,
  openPopupWindow,
  restartWorker,
} from "./harness"
import { documentLayoutFaults } from "./layout-faults"
import { type MockBitwardenServer, startMockBitwarden } from "./mock-bitwarden"
import { MockPasswordsHelper, PAIRING_CODE } from "./mock-passwords-helper"
import { startTestSite } from "./test-site"

const debug = process.env.KEYWARD_DEBUG === "1"
const path = "options.html#diagnostics"
const username = "fixture-user@example.test"
const password = "fixture-password"
const itemName = "Fixture activity item"
const privateQuery = "private-search-fixture"
const host = "127.0.0.1"

async function openLog(extension: ExtensionHarness) {
  const page = await enableLogging(extension)
  await page
    .getByRole("navigation")
    .getByRole("link", { name: /^(Logs|日志)$/ })
    .click()
  await page
    .getByRole("button", { name: /^(Stop recording|停止记录)$/ })
    .waitFor()
  return page
}

async function capture(page: Page, name: string) {
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    )
    await Promise.allSettled(
      document
        .getAnimations()
        .filter(
          (animation) => animation.effect?.getTiming().iterations !== Infinity,
        )
        .map((animation) => animation.finished),
    )
  })
  if (process.env.KEYWARD_UI_SHOTS_DIR)
    await page.screenshot({
      path: `${process.env.KEYWARD_UI_SHOTS_DIR}/diagnostics-${name}.png`,
      fullPage: true,
    })
  expect(await page.evaluate(documentLayoutFaults), name).toEqual([])
}

// Keep the local site active in its normal window while the extension queries it.
async function visitPopup(
  extension: ExtensionHarness,
  site: Page,
  sync?: MockBitwardenServer,
) {
  await site.bringToFront()
  const popup = await openPopupWindow(extension, "popup.html", 380, 600)
  try {
    popup.setDefaultTimeout(5000)
    await popup
      .locator("[data-row]")
      .filter({ hasText: username })
      .first()
      .waitFor()
    if (!sync) return
    const before = sync.state.syncCount
    const button = popup.getByRole("button", { name: "Sync vaults" })
    await button.click()
    await expect.poll(() => sync.state.syncCount).toBeGreaterThan(before)
    await expect.poll(() => button.getAttribute("aria-busy")).not.toBe("true")
    const search = popup.getByRole("searchbox")
    await search.fill(privateQuery)
    await popup.getByText("No matches", { exact: true }).waitFor()
    await search.press("Escape")
    await popup
      .locator("[data-row]")
      .filter({ hasText: username })
      .first()
      .waitFor()
  } catch (error) {
    if (process.env.KEYWARD_UI_SHOTS_DIR)
      await popup.screenshot({
        path: `${process.env.KEYWARD_UI_SHOTS_DIR}/diagnostics-popup-failed.png`,
      })
    throw error
  } finally {
    await popup.close()
  }
}

// Capture just this page's write so the test never touches the system clipboard.
async function copyReport(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: async (value: string) => {
        document.body.dataset.report = value
      },
    })
  })
  await page.getByRole("button", { name: "Copy report", exact: true }).click()
  const report = await page.locator("body").getAttribute("data-report")
  if (!report) throw new Error("No report copied")
  return report
}

it("keeps logs off until explicitly enabled and hides settings without resetting them", async () => {
  const extension = await launchExtension()
  try {
    await extension.clearStorage()
    const page = await extension.openExtensionPage(path)
    await page
      .getByRole("heading", { name: "General", exact: true })
      .waitFor({ timeout: 4000 })
    expect(await page.locator('a[href="#diagnostics"]').count()).toBe(0)
    expect(
      await page
        .getByRole("button", { name: /^(Start|Stop) recording$/ })
        .count(),
    ).toBe(0)
    const toggle = page.getByRole("switch", { name: "Enable logging" })
    const size = page.getByRole("combobox", { name: "Size limit" })
    const logs = page.getByRole("link", { name: "Logs", exact: true })
    expect(await toggle.getAttribute("aria-checked")).toBe("false")
    expect(await size.count()).toBe(0)
    await toggle.click()
    await logs.waitFor()
    await expect.poll(() => size.textContent()).toContain("5 MiB")
    for (const [name, option] of [
      ["Log level", "ERROR"],
      ["Size limit", "10 MiB"],
      ["Auto-stop", "After 15 minutes"],
    ] as const) {
      await page.getByRole("combobox", { name }).click()
      await page.getByRole("option", { name: option, exact: true }).click()
    }
    const other = await extension.openExtensionPage(path)
    const stop = other.getByRole("button", { name: "Stop recording" })
    await stop.waitFor()
    const generalLevel = page.getByRole("combobox", { name: "Log level" })
    const logLevel = other.getByRole("combobox", { name: "Log level" })
    expect(await logLevel.textContent()).toContain("ERROR")
    await logLevel.click()
    await expect
      .poll(() => other.getByRole("option").allTextContents())
      .toEqual(["ERROR", "WARN", "INFO", "DEBUG", "TRACE"])
    await other.getByRole("option", { name: "TRACE", exact: true }).click()
    await expect.poll(() => generalLevel.textContent()).toContain("TRACE")
    await stop.click()
    const start = other.getByRole("button", { name: "Start recording" })
    await start.waitFor()
    await logLevel.click()
    await other.getByRole("option", { name: "ERROR", exact: true }).click()
    await expect.poll(() => generalLevel.textContent()).toContain("ERROR")
    expect(await start.getAttribute("aria-pressed")).toBe("false")
    await page.bringToFront()
    await toggle.click()
    await logs.waitFor({ state: "hidden" })
    expect(await size.count()).toBe(0)
    await other.getByRole("switch", { name: "Enable logging" }).waitFor()
    await page.reload()
    await toggle.waitFor()
    expect(await logs.count()).toBe(0)
    await toggle.press("Space")
    await logs.waitFor()
    expect(await size.textContent()).toContain("10 MiB")
    expect(
      await page.getByRole("combobox", { name: "Auto-stop" }).textContent(),
    ).toContain("After 15 minutes")
    expect(
      await page.getByRole("combobox", { name: "Log level" }).textContent(),
    ).toContain("ERROR")
  } finally {
    await extension.close()
  }
})

it("records activity away from settings and exports a frozen, redacted report", async ({
  onTestFinished,
}) => {
  const site = await startTestSite()
  onTestFinished(() => site.close())
  const server = await startMockBitwarden()
  onTestFinished(() => server.close())
  const extension = await launchExtension({ showsScrollbars: true })
  onTestFinished(() => extension.close())
  const origin = site.origin.replace("localhost", host)
  server.reset({
    ciphers: [
      {
        Id: "fixture-item-id",
        Type: 1,
        Edit: true,
        Reprompt: 0,
        Name: server.encrypt(itemName),
        Login: {
          Username: server.encrypt(username),
          Password: server.encrypt(password),
          Uris: [{ Uri: server.encrypt(origin), Match: null }],
        },
      },
    ],
  })
  await extension.seedBitwarden({
    server,
    name: "Fixture vault",
    settings: { theme: "light" },
  })
  const page = await openLog(extension)
  page.setDefaultTimeout(5000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const heading = page.getByRole("heading", {
    name: "Logs",
    exact: true,
  })
  const toggle = page.getByRole("button", {
    name: /^(Start|Stop) recording$/,
  })
  const rows = page.locator("[data-activity-row]")
  const operation = (name: string) => rows.filter({ hasText: name })
  const search = page.getByRole("textbox", { name: "Filter activity" })
  const recording = () => toggle.getAttribute("aria-pressed")

  await heading.waitFor()
  await expect.poll(recording).toBe("true")
  await toggle.click()
  await expect.poll(recording).toBe("false")
  if (await rows.count()) {
    await page.getByRole("button", { name: "Clear log", exact: true }).click()
    await expect.poll(() => rows.count()).toBe(0)
  }
  expect(await page.getByRole("switch").count()).toBe(0)
  expect(
    await page.getByRole("button", { name: "Download log" }).isDisabled(),
  ).toBe(true)
  const localPage = await extension.context.newPage()
  const loginUrl = `${origin}/login`
  await localPage.goto(
    `${loginUrl}?marker=private-path-fixture#private-fragment`,
    {
      waitUntil: "networkidle",
    },
  )
  await visitPopup(extension, localPage)
  await page.bringToFront()
  expect(await rows.count()).toBe(0)
  await capture(page, "empty")

  await toggle.click()
  await expect.poll(recording).toBe("true")
  await page.getByRole("link", { name: "General", exact: true }).click()
  await page.getByRole("heading", { name: "General", exact: true }).waitFor()
  await visitPopup(extension, localPage, server)
  await page.bringToFront()
  await page.getByRole("link", { name: "Logs", exact: true }).click()
  await heading.waitFor()
  await expect.poll(recording).toBe("true")
  await operation("vault.match").filter({ hasText: host }).first().waitFor()
  await operation("vault.sync").first().waitFor()
  await operation("popup.search").first().waitFor()
  const state = operation("popup.state").first()
  await state.waitFor()
  await toggle.click()
  await expect.poll(recording).toBe("false")
  const count = await rows.count()
  await capture(page, "activity")
  const allFields = page.getByRole("button", {
    name: "All fields",
    exact: true,
  })
  await allFields.click()
  expect(await allFields.getAttribute("aria-pressed")).toBe("true")
  await capture(page, "verbose")
  await allFields.click()
  if ((await state.getAttribute("aria-expanded")) !== "true")
    await state.click()
  expect(await state.getAttribute("aria-expanded")).toBe("true")
  const inspector = page.getByRole("region", { name: "Details" })
  const fields = inspector.getByRole("tab", { name: "Fields" })
  await inspector.getByRole("heading", { name: "Input", exact: true }).waitFor()
  await inspector
    .getByRole("heading", { name: "Outcome", exact: true })
    .waitFor()
  expect(await inspector.textContent()).toContain(loginUrl)
  await capture(page, "detail")
  await inspector.getByRole("tab", { name: "JSON" }).click()
  const stateJson = (await page.locator("section pre").textContent()) ?? ""
  expect(JSON.parse(stateJson)).toMatchObject({
    operation: "popup.state",
    result: { url: loginUrl },
  })
  expect(stateJson).not.toMatch(/private-path-fixture|private-fragment/)
  await capture(page, "json")
  await fields.click()
  await page.getByRole("button", { name: /Related requests/ }).click()
  expect(await operation("popup.state").count()).toBe(1)
  expect(await operation("vault.match").count()).toBe(1)
  const related = JSON.parse(await copyReport(page)).entries
  expect(related).toHaveLength(6)
  expect(related[3]).toMatchObject({
    operation: "cache.open",
    parentId: related[2].id,
    level: "TRACE",
    result: { cacheHit: expect.any(Boolean) },
  })
  expect(related[4]).toMatchObject({
    level: "TRACE",
    parentId: related[2].id,
    operation: expect.stringMatching(/^match\.(cache|snapshot)$/),
  })
  expect(related[5]).toMatchObject({
    level: "TRACE",
    operation: "match.rule",
    parentId: related[2].id,
    params: { checks: 1, matches: 1 },
  })
  const parent = related.find(
    (item: { operation: string }) => item.operation === "popup.state",
  )
  expect(related).toContainEqual(
    expect.objectContaining({
      operation: "vault.match",
      parentId: parent.id,
    }),
  )
  const lookup = operation("vault.lookup").first()
  await lookup.click()
  await inspector.locator("dd").filter({ hasText: username }).waitFor()
  await capture(page, "lookup")
  await page.setViewportSize({ width: 390, height: 844 })
  await capture(page, "lookup-narrow")
  await page.setViewportSize({ width: 1440, height: 900 })
  await lookup.press("ArrowUp")
  const middle = operation("vault.match").first()
  await expect.poll(() => middle.getAttribute("aria-expanded")).toBe("true")
  await middle.press("ArrowDown")
  await expect.poll(() => lookup.getAttribute("aria-expanded")).toBe("true")
  await inspector.getByRole("tab", { name: "JSON" }).click()
  await page.keyboard.press("Escape")
  await expect.poll(() => lookup.getAttribute("aria-expanded")).toBe("false")
  expect(await lookup.evaluate((item) => item === document.activeElement)).toBe(
    true,
  )
  expect(related[2]).toMatchObject({
    operation: "vault.lookup",
    parentId: related[1].id,
    source: "bitwarden",
    result: { candidates: 1, matches: 1, cacheHit: expect.any(Boolean) },
  })
  expect(JSON.stringify(related)).not.toContain(username)
  expect(JSON.stringify(related)).not.toContain(loginUrl)
  expect(parent.result.url).toBe("[REDACTED]")
  await page.getByRole("button", { name: "Copy log", exact: true }).click()
  const lines = await page.locator("body").getAttribute("data-report")
  expect(lines?.split("\n")).toHaveLength(related.length)
  expect(lines).toContain("vault.lookup")
  expect(lines).not.toContain(username)
  expect(lines).not.toContain(host)
  expect(lines).not.toMatch(/\/login|private-path-fixture|private-fragment/)
  await page.evaluate(() => {
    Reflect.deleteProperty(navigator.clipboard, "writeText")
  })
  await search.fill("vault.match")
  await expect
    .poll(() => rows.filter({ hasNotText: "vault.match" }).count())
    .toBe(0)
  await operation("vault.match").first().waitFor()
  await page.setViewportSize({ width: 390, height: 840 })
  await capture(page, "filtered-narrow")
  await search.fill("")
  await expect.poll(() => rows.count()).toBe(count)
  await capture(page, "narrow")
  await page.setViewportSize({ width: 1440, height: 900 })

  await visitPopup(extension, localPage)
  await page.bringToFront()
  await page.reload()
  await state.waitFor()
  expect(await recording()).toBe("false")
  expect(await rows.count()).toBe(count)
  const report = await copyReport(page)
  for (const value of [
    host,
    "private-path-fixture",
    "private-fragment",
    "/login",
    privateQuery,
    username,
    password,
    itemName,
    "fixture-item-id",
    "Fixture vault",
    server.email,
    server.userId,
    "e2e-token",
    "mock-refresh-token",
  ])
    expect(report).not.toContain(value)
  const parsed = JSON.parse(report)
  expect(parsed.version).toEqual(expect.any(String))
  expect(parsed.entries).toHaveLength(count)
  expect(parsed.entries).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        operation: "popup.state",
        status: "ok",
        result: expect.objectContaining({ vaults: 1 }),
      }),
      expect.objectContaining({
        operation: "vault.match",
        site: expect.stringMatching(/^site-\d+$/),
      }),
      expect.objectContaining({
        operation: "popup.search",
        params: expect.objectContaining({ hasQuery: true }),
      }),
      expect.objectContaining({
        channel: "http",
        source: "bitwarden",
        operation: "vault.sync",
        status: "ok",
      }),
    ]),
  )

  await page
    .getByRole("button", { name: "Preview report", exact: true })
    .click()
  await page
    .getByText(/site-\d+/)
    .first()
    .waitFor()
  await capture(page, "report")
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: "Clear log", exact: true }).click()
  await expect.poll(() => rows.count()).toBe(0)
  expect(await recording()).toBe("false")
})

it("records before the first visit, remembers log settings and respects a stop after clearing and restarting", async ({
  onTestFinished,
}) => {
  const extension = await launchExtension()
  onTestFinished(() => extension.close())
  await extension.clearStorage({ theme: "light", appleEnabled: false })
  const page = await enableLogging(extension)
  const popup = await extension.openExtensionPage("popup.html")
  await popup.waitForLoadState("networkidle")
  await page.bringToFront()
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Logs", exact: true })
    .click()
  page.setDefaultTimeout(5000)
  const settings = page.getByRole("button", { name: "Log settings" })
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true })
  const rows = page.locator("[data-activity-row]")
  await rows.filter({ hasText: "popup.state" }).first().waitFor()
  await button("Stop recording").click()
  await button("Start recording").waitFor()
  expect(await settings.textContent()).toContain("/ 5 MiB")
  await settings.click()
  const dialog = page.getByRole("dialog", { name: "Log settings" })
  const limit = dialog.getByRole("combobox", { name: "Size limit" })
  expect(await limit.textContent()).toContain("5 MiB (default)")
  expect(await button("Apply").isDisabled()).toBe(true)
  await limit.click()
  const options = page.getByRole("option")
  await expect
    .poll(() => options.allTextContents())
    .toEqual(["1 MiB", "2 MiB", "5 MiB (default)", "10 MiB", "20 MiB"])
  await page.getByRole("option", { name: "2 MiB", exact: true }).click()
  await button("Cancel").click()
  expect(await settings.textContent()).toContain("/ 5 MiB")
  await settings.click()
  expect(await limit.textContent()).toContain("5 MiB (default)")
  await limit.click()
  await page.getByRole("option", { name: "10 MiB", exact: true }).click()
  await capture(page, "log-settings")
  await page.setViewportSize({ width: 360, height: 640 })
  await capture(page, "log-settings-narrow")
  await button("Apply").click()
  await expect.poll(() => settings.textContent()).toContain("/ 10 MiB")
  await button("Clear log").click()
  await expect.poll(() => rows.count()).toBe(0)
  await restartWorker(extension, popup, extension.serviceWorker)
  await page.bringToFront()
  await button("Reconnect").click()
  await button("Start recording").waitFor()
  expect(await settings.textContent()).toContain("0 B / 10 MiB")
  await page.reload()
  await button("Start recording").waitFor()
  expect(await settings.textContent()).toContain("0 B / 10 MiB")
  await button("Start recording").click()
  await button("Stop recording").waitFor()
  await popup.reload()
  await rows.filter({ hasText: "popup.state" }).first().waitFor()
})

it("shares recording state, survives worker restart and clears a stale preview", async ({
  onTestFinished,
}) => {
  const extension = await launchExtension()
  onTestFinished(() => extension.close())
  await extension.clearStorage({
    theme: "dark",
    language: "zh-CN",
    appleEnabled: false,
  })
  const page = await openLog(extension)
  page.setDefaultTimeout(5000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const toggle = page.getByRole("button", { name: /^(开始|停止)记录$/ })
  await expect.poll(() => toggle.getAttribute("aria-pressed")).toBe("true")
  const other = await extension.openExtensionPage("popup.html")
  await page.locator("[data-activity-row]").first().waitFor()
  await restartWorker(extension, other, extension.serviceWorker)
  await page.bringToFront()
  await page.getByRole("button", { name: "重新连接" }).click()
  await page.getByText("worker.restart", { exact: true }).first().waitFor()
  expect(await toggle.getAttribute("aria-pressed")).toBe("true")
  await capture(page, "zh-recording")
  await page.getByRole("button", { name: "日志设置" }).click()
  await page
    .getByRole("dialog", { name: "日志设置" })
    .getByText(/预计可保留约/)
    .waitFor()
  await capture(page, "zh-log-settings")
  await page.getByRole("button", { name: "取消", exact: true }).click()
  const second = await extension.openExtensionPage(path)
  await expect
    .poll(() =>
      second
        .getByRole("button", { name: /^(开始|停止)记录$/ })
        .getAttribute("aria-pressed"),
    )
    .toBe("true")
  await second.getByRole("button", { name: /^(开始|停止)记录$/ }).click()
  await expect.poll(() => toggle.getAttribute("aria-pressed")).toBe("false")
  await page.bringToFront()
  await page.getByRole("button", { name: "预览报告" }).click()
  const dialog = page.getByRole("dialog")
  await dialog.waitFor()
  await capture(page, "zh-report")
  await second.getByRole("button", { name: "清空日志" }).click()
  await dialog.waitFor({ state: "hidden" })
  expect(await page.locator("[data-activity-row]").count()).toBe(0)
})

it("filters a failed Bitwarden sync and copies only the redacted HTTP error", async ({
  onTestFinished,
}) => {
  const server = await startMockBitwarden()
  onTestFinished(() => server.close())
  const extension = await launchExtension()
  onTestFinished(() => extension.close())
  await extension.seedBitwarden({ server, name: "Private sync fixture" })
  const page = await openLog(extension)
  page.setDefaultTimeout(5000)
  const toggle = page.getByRole("button", {
    name: /^(Start|Stop) recording$/,
  })
  const rows = page.locator("[data-activity-row]")
  const syncs = rows.filter({ hasText: "GET vault.sync" })
  await expect.poll(() => toggle.getAttribute("aria-pressed")).toBe("true")

  // Record both outcomes so an unfiltered copy cannot pass the error-only check.
  const popup = await extension.openExtensionPage("popup.html")
  const sync = popup.getByRole("button", { name: "Sync vaults" })
  await sync.click()
  await syncs.filter({ hasText: "200 · OK" }).first().waitFor()
  server.failNext({ method: "GET", path: "/api/sync", kind: "500" })
  await sync.click()
  await syncs.filter({ hasText: "500 · Error" }).waitFor()
  await popup.close()
  await page.bringToFront()
  await toggle.click()
  await expect.poll(() => toggle.getAttribute("aria-pressed")).toBe("false")

  const all = await rows.count()
  const channel = page.getByRole("combobox", { name: "Channel" })
  const errors = page.getByRole("button", { name: /^Errors \d+/ })
  const search = page.getByRole("textbox", { name: "Filter activity" })
  await page.keyboard.press("/")
  const focused = () =>
    search.evaluate((input) => document.activeElement === input)
  await expect.poll(focused).toBe(true)
  await page.keyboard.type("vault.sync")
  expect(await search.inputValue()).toBe("vault.sync")
  await expect
    .poll(() => rows.filter({ hasNotText: "vault.sync" }).count())
    .toBe(0)
  expect(await syncs.count()).toBeGreaterThanOrEqual(2)
  await page.keyboard.press("Escape")
  expect(await search.inputValue()).toBe("")
  expect(await focused()).toBe(true)
  await expect.poll(() => rows.count()).toBe(all)
  await page.keyboard.press("Escape")
  expect(await focused()).toBe(false)

  await search.fill("op:vault.sync http:5xx method:get")
  await expect.poll(() => rows.count()).toBe(1)
  expect(await rows.textContent()).toContain("500 · Error")
  await search.fill("")
  await channel.click()
  await page.getByRole("option", { name: "HTTP", exact: true }).click()
  expect(await rows.count()).toBeLessThan(all)
  expect(await rows.filter({ hasNotText: "HTTP" }).count()).toBe(0)
  expect(await syncs.count()).toBeGreaterThanOrEqual(2)
  const successId = await syncs
    .filter({ hasText: "200 · OK" })
    .last()
    .getAttribute("data-activity-row")
  await errors.click()
  expect(await errors.getAttribute("aria-pressed")).toBe("true")
  expect(await syncs.filter({ hasText: "200 · OK" }).count()).toBe(0)
  await search.fill("vault.sync")
  await expect.poll(() => rows.count()).toBe(1)
  expect(await rows.textContent()).toContain("500 · Error")
  expect(await rows.getAttribute("data-level")).toBe("ERROR")
  const failureId = await rows.getAttribute("data-activity-row")
  await rows.click()
  const details = page.getByRole("region", { name: "Details" })
  // Compare against the preceding success even though the error filter hides it.
  await details
    .getByRole("tab", { name: `Compare with #${successId}`, exact: true })
    .click()
  await details
    .getByText(`Previous call #${successId}`, { exact: true })
    .waitFor()
  await details.getByText(`This call #${failureId}`, { exact: true }).waitFor()
  const status = details
    .getByRole("tabpanel", { name: /Compare with/ })
    .getByText("httpStatus", { exact: true })
    .locator("..")
  expect(await status.locator("span").allTextContents()).toEqual([
    "httpStatus",
    "200",
    "500",
  ])
  await capture(page, "compare")
  await details.getByRole("button", { name: /Related requests #/ }).click()
  await rows.filter({ hasText: "popup.syncAll" }).waitFor()
  expect(await search.inputValue()).toMatch(/^#\d+$/)
  expect(await channel.textContent()).toContain("All channels")
  expect(await errors.getAttribute("aria-pressed")).toBe("false")
  await page.getByRole("button", { name: "Back to results" }).click()
  expect(await search.inputValue()).toBe("vault.sync")
  expect(await channel.textContent()).toContain("HTTP")
  expect(await errors.getAttribute("aria-pressed")).toBe("true")
  await expect.poll(() => rows.count()).toBe(1)
  expect(await rows.getAttribute("data-activity-row")).toBe(failureId)
  expect(await rows.getAttribute("aria-expanded")).toBe("true")

  const report = await copyReport(page)
  expect(JSON.parse(report).entries).toEqual([
    expect.objectContaining({
      channel: "http",
      source: "bitwarden",
      operation: "vault.sync",
      method: "GET",
      status: "error",
      httpStatus: 500,
      error: "http",
    }),
  ])
  for (const sensitive of [
    server.url,
    host,
    server.email,
    server.userId,
    "Private sync fixture",
    "e2e-token",
    "mock-refresh-token",
    "An error has occurred.",
    "/api/sync",
  ])
    expect(report).not.toContain(sensitive)

  await search.fill("no-such-operation")
  await page.getByText("No matching entries", { exact: true }).waitFor()
  await page.getByRole("button", { name: "Reset filters" }).click()
  await expect.poll(() => rows.count()).toBe(all)
  expect(await search.inputValue()).toBe("")
  expect(await channel.textContent()).toContain("All channels")
  expect(await errors.getAttribute("aria-pressed")).toBe("false")
})

it.runIf(debug)(
  "shows and exports the disabled Apple session state without starting pairing",
  async ({ onTestFinished }) => {
    const extension = await launchExtension()
    onTestFinished(() => extension.close())
    // Block all native access, including the fresh profile's independent setup check.
    await extension.serviceWorker.evaluate(() => {
      const { runtime } = (globalThis as unknown as { chrome: typeof browser })
        .chrome
      runtime.connectNative = () => {
        performance.mark("unexpected-native-connection")
        throw new Error("Native connections are disabled in this test")
      }
    })
    await extension.clearStorage({ language: "zh-CN", appleEnabled: false })
    // On macOS the welcome page asks apple.checkSetup even when Passwords is off.
    const welcomeUrl = extension.extensionUrl("welcome.html")
    const findWelcome = () =>
      extension.context.pages().find((tab) => tab.url() === welcomeUrl)
    await expect.poll(() => !!findWelcome()).toBe(true)
    const welcome = findWelcome()
    if (!welcome) throw new Error("Missing install welcome page")
    await welcome.waitForLoadState("networkidle")
    await welcome.close()
    await extension.serviceWorker.evaluate(() =>
      performance.clearMarks("unexpected-native-connection"),
    )
    const page = await openLog(extension)
    page.setDefaultTimeout(5000)
    const toggle = page.getByRole("button", { name: /^(开始|停止)记录$/ })
    await expect.poll(() => toggle.getAttribute("aria-pressed")).toBe("true")
    const scripts: string[] = []
    page.on("request", (request) => {
      if (request.resourceType() === "script") scripts.push(request.url())
    })
    await page.getByRole("link", { name: "协议调试" }).click()
    await page.getByText("Passwords 已关闭，请在密码库中启用。").waitFor()
    expect(await page.getByRole("button", { name: "开始配对" }).count()).toBe(0)
    await page.getByRole("link", { name: "日志" }).click()

    const rows = page.locator("[data-activity-row]")
    expect(scripts).toEqual([])
    const session = rows.filter({ hasText: "options.appleSession" }).first()
    await session.waitFor()
    await toggle.click()
    await expect.poll(() => toggle.getAttribute("aria-pressed")).toBe("false")
    if ((await session.getAttribute("aria-expanded")) !== "true")
      await session.click()
    await capture(page, "zh-session")
    await page.getByRole("tab", { name: "JSON" }).click()
    const details = page.locator("section pre")
    await details.first().waitFor()
    const json = (await details.allTextContents()).join("\n")
    expect(json).toMatch(/"kind"\s*:\s*"state"/)
    expect(json).toMatch(/"phase"\s*:\s*"disabled"/)

    const search = page.getByRole("textbox", { name: "筛选日志" })
    await search.fill("startPairing")
    await page.getByText("没有符合条件的记录").waitFor()
    await search.fill("phase")
    await session.waitFor()
    await page.evaluate(() => {
      Object.defineProperty(navigator.clipboard, "writeText", {
        configurable: true,
        value: async (value: string) => {
          document.body.dataset.report = value
        },
      })
    })
    await page.getByRole("button", { name: "复制报告", exact: true }).click()
    const report = await page.locator("body").getAttribute("data-report")
    if (!report) throw new Error("No session report copied")
    expect(JSON.parse(report).entries).toContainEqual(
      expect.objectContaining({
        operation: "options.appleSession",
        status: "ok",
        params: expect.objectContaining({ kind: "state" }),
        result: expect.objectContaining({ phase: "disabled" }),
      }),
    )
    expect(
      await extension.serviceWorker.evaluate(
        () =>
          performance.getEntriesByName("unexpected-native-connection").length,
      ),
    ).toBe(0)
  },
)

it.runIf(debug)(
  "links a popup lookup to Apple commands and explains a duplicate without copying local login names",
  async ({ onTestFinished }) => {
    const extension = await launchExtension()
    onTestFinished(() => extension.close())
    const helper = await MockPasswordsHelper.install(extension)
    onTestFinished(() => helper.close())
    const site = await startTestSite()
    onTestFinished(() => site.close())
    const login = { username, password, site: host }
    helper.logins = [login, { ...login }]
    await extension.clearStorage({ language: "en", appleEnabled: true })
    const page = await enableLogging(extension)
    await page.getByRole("link", { name: "Protocol debug" }).click()
    page.setDefaultTimeout(5000)
    await page.getByRole("button", { name: "Start pairing" }).click()
    const pin = page.getByLabel("Pairing code", { exact: true })
    await pin.fill(PAIRING_CODE)
    await pin.press("Enter")
    await page.getByRole("button", { name: "Lock", exact: true }).waitFor()
    const local = await extension.context.newPage()
    await local.goto(`${site.origin.replace("localhost", host)}/login`, {
      waitUntil: "networkidle",
    })
    await page.bringToFront()
    await page.getByRole("link", { name: "Logs", exact: true }).click()
    const toggle = page.getByRole("button", {
      name: /^(Start|Stop) recording$/,
    })
    await expect.poll(() => toggle.getAttribute("aria-pressed")).toBe("true")
    await visitPopup(extension, local)
    await page.bringToFront()
    const rows = page.locator("[data-activity-row]")
    await rows.filter({ hasText: "GetLoginNamesForUrl" }).first().waitFor()
    await rows.filter({ hasText: username }).first().waitFor()
    // Same primary host, distinct ports. The helper recognizes the page via an additional site.
    const primary = "router.example.test"
    helper.logins = [8443, 9443].map((port) => ({
      ...login,
      site: `${primary}:${port}`,
      alsoFor: [host],
    }))
    await local.bringToFront()
    const popup = await openPopupWindow(extension, "popup.html", 380, 600)
    const search = popup.getByRole("searchbox")
    await popup.locator("[data-row]").first().waitFor()
    await search.fill("synthetic words")
    await popup.getByText("No matches", { exact: true }).waitFor()
    expect(await rows.filter({ hasText: "synthetic words" }).count()).toBe(0)
    // A direct background search still records why it skipped the helper.
    await popup.evaluate(() => {
      const { chrome } = globalThis as unknown as {
        chrome: { runtime: { sendMessage(message: object): Promise<unknown> } }
      }
      return chrome.runtime.sendMessage({
        keyward: 1,
        type: "popup.search",
        payload: { scope: "apple", query: "non-site query" },
      })
    })
    await rows.filter({ hasText: "Not a site address" }).first().waitFor()
    await search.fill("empty.example.test")
    await rows
      .filter({ hasText: "GetLoginNamesForUrl" })
      .filter({ hasText: "Helper returned 0 entries" })
      .first()
      .waitFor()
    const ipQuery = `${host}:8443/login`
    await search.fill(ipQuery)
    const searchRoot = rows
      .filter({ hasText: "popup.search" })
      .filter({ hasText: ipQuery })
    await searchRoot.filter({ hasText: "Different ports merged" }).waitFor()
    await popup.close()
    await page.bringToFront()
    await toggle.click()
    await expect.poll(() => toggle.getAttribute("aria-pressed")).toBe("false")
    await page.setViewportSize({ width: 1440, height: 1024 })
    await searchRoot.click()
    await page.getByRole("button", { name: /Related requests/ }).click()
    const merged = rows
      .filter({ hasText: "vault.search" })
      .filter({ hasText: "differed only by port" })
    await merged.waitFor()
    expect(await merged.getAttribute("aria-expanded")).toBe("true")
    expect(await merged.getAttribute("data-level")).toBe("WARN")
    const view = page.getByRole("region", { name: "Details" })
    expect(await view.textContent()).toContain(ipQuery)
    const command = rows.filter({ hasText: "GetLoginNamesForUrl" })
    expect(await command.textContent()).toContain(`url="${host}"`)
    expect(await command.textContent()).toContain("Helper returned 2 entries")
    await capture(page, "port-merge")
    const explain = view.getByRole("button", { name: "portCollisions · Help" })
    await explain.hover()
    await page.getByText(/Only the saved port differed/).waitFor()
    await capture(page, "port-explanation")
    await page.keyboard.press("Escape")
    await page
      .getByText(/Only the saved port differed/)
      .waitFor({ state: "hidden" })
    expect(await merged.getAttribute("aria-expanded")).toBe("true")
    const searchReport = await copyReport(page)
    const calls = JSON.parse(searchReport).entries
    expect(calls.slice(0, 2)).toMatchObject([
      { operation: "popup.search", params: { query: "[REDACTED]" } },
      {
        operation: "vault.search",
        parentId: calls[0].id,
        result: {
          siteQuery: true,
          listed: 2,
          candidates: 2,
          duplicates: 1,
          portCollisions: 1,
          secondaryHostMatches: 1,
          matches: 1,
          url: "[REDACTED]",
        },
      },
    ])
    expect(calls).toContainEqual(
      expect.objectContaining({
        cmd: 4,
        parentId: calls[1].id,
        params: expect.objectContaining({ url: "[REDACTED]" }),
        result: expect.objectContaining({ queryStatus: 0, entries: 2 }),
      }),
    )
    const native = calls.find((row: { cmd?: number }) => row.cmd === 4)
    expect(native.result).toMatchObject({
      listed: 2,
      logins: 2,
      invalidEntries: 0,
    })
    expect(
      calls.filter((row: { parentId?: number }) => row.parentId === native.id),
    ).toMatchObject([
      { operation: "apple.send", level: "TRACE" },
      {
        operation: "apple.reply",
        level: "TRACE",
        params: { replyMatch: "tag" },
      },
    ])
    expect(calls).toContainEqual(
      expect.objectContaining({
        operation: "apple.merge",
        level: "TRACE",
        params: expect.objectContaining({ matches: 1, duplicates: 1 }),
      }),
    )
    for (const sensitive of [username, password, host, primary, ipQuery])
      expect(searchReport).not.toContain(sensitive)
    await page.getByRole("button", { name: "Back to results" }).click()
    // Only check this request's children. The toolbar can refresh concurrently.
    await rows.filter({ hasText: "Not a site address" }).first().click()
    await page.getByRole("button", { name: /Related requests/ }).click()
    await rows.filter({ hasText: "non-site query" }).first().waitFor()
    expect(await rows.filter({ hasText: "GetLoginNamesForUrl" }).count()).toBe(
      0,
    )
    await page.getByRole("button", { name: "Back to results" }).click()
    await rows.filter({ hasText: username }).first().click()
    await page.getByRole("button", { name: /Related requests/ }).click()
    await capture(page, "apple-lookup")
    const report = await copyReport(page)
    const { entries } = JSON.parse(report)
    expect(entries.slice(0, 3)).toMatchObject([
      { operation: "popup.state" },
      { operation: "vault.match", parentId: entries[0].id },
      {
        operation: "vault.lookup",
        source: "apple",
        parentId: entries[1].id,
        result: { candidates: 2, duplicates: 1, siteFiltered: 0, matches: 1 },
      },
    ])
    expect(entries).toContainEqual(
      expect.objectContaining({
        cmd: 4,
        operation: "GetLoginNamesForUrl",
        parentId: entries[2].id,
        params: expect.objectContaining({ hasUrl: true, timeoutMs: 15000 }),
      }),
    )
    for (const sensitive of [username, password, host])
      expect(report).not.toContain(sensitive)
    expect(helper.queries).not.toContain(5)
  },
)

it("explains why a locked vault skipped matching directly in the log and in copied text", async ({
  onTestFinished,
}) => {
  const extension = await launchExtension()
  onTestFinished(() => extension.close())
  const site = await startTestSite()
  onTestFinished(() => site.close())
  const server = await startMockBitwarden()
  onTestFinished(() => server.close())
  await extension.seedBitwarden({
    server,
    name: "Fixture locked vault",
    unlocked: false,
    settings: { language: "zh-CN", theme: "dark" },
  })
  const page = await openLog(extension)
  page.setDefaultTimeout(6000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const toggle = page.getByRole("button", { name: /^(开始|停止)记录$/ })
  await expect.poll(() => toggle.getAttribute("aria-pressed")).toBe("true")
  const local = await extension.context.newPage()
  await local.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
  const popup = await openPopupWindow(extension, "popup.html", 380, 600)
  const logs = page.locator("[data-activity-row]")
  const locked = logs.filter({ hasText: "密码库已锁定" })
  await locked.first().waitFor()
  await logs.filter({ hasText: "popup.state" }).first().waitFor()
  await popup.close()
  await page.bringToFront()
  await toggle.click()
  await expect.poll(() => toggle.getAttribute("aria-pressed")).toBe("false")
  await capture(page, "zh-locked")
  await locked.first().click()
  await capture(page, "zh-dark-detail")
  await page.getByRole("button", { name: "收起详情" }).click()
  await page.getByRole("button", { name: /^警告/ }).click()
  await locked.first().waitFor()
  expect(await logs.filter({ hasNotText: "WARN" }).count()).toBe(0)
  expect(await locked.first().getAttribute("aria-expanded")).toBe("false")
  await page.getByRole("textbox", { name: "筛选日志" }).fill("锁定")
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: async (value: string) => {
        document.body.dataset.plain = value
      },
    })
  })
  await page.getByRole("button", { name: "复制日志", exact: true }).click()
  const plain = await page.locator("body").getAttribute("data-plain")
  expect(plain).toContain("WARN")
  expect(plain).toContain("未查询登录项")
  expect(plain).toContain("queried=0")
  expect(plain).toContain("site-1")
  expect(plain).not.toContain("localhost")
  expect(plain).not.toContain("Fixture locked vault")
})

it("shows fill details locally and masks credentials, sites and menu tokens in both copies", async ({
  onTestFinished,
}) => {
  const site = await startTestSite()
  onTestFinished(() => site.close())
  const server = await startMockBitwarden()
  onTestFinished(() => server.close())
  const extension = await launchExtension()
  onTestFinished(() => extension.close())
  const origin = site.origin.replace("localhost", host)
  server.addLogin({ username, password, uri: origin })
  await extension.seedBitwarden({
    server,
    settings: { autoSubmit: false, appleEnabled: false },
  })

  const page = await openLog(extension)
  page.setDefaultTimeout(6000)
  const toggle = page.getByRole("button", {
    name: /^(Start|Stop) recording$/,
  })
  await expect.poll(() => toggle.getAttribute("aria-pressed")).toBe("true")
  const local = await extension.context.newPage()
  local.setDefaultTimeout(6000)
  await local.goto(`${origin}/login`, { waitUntil: "networkidle" })
  // Guard the local form as well as checking that the fill disabled submission.
  await local.evaluate(() => {
    document.addEventListener(
      "submit",
      (event) => {
        event.preventDefault()
        event.stopImmediatePropagation()
        document.body.dataset.submitted = "true"
      },
      true,
    )
  })
  await local.locator("#password").click()
  const menu = local.frameLocator('iframe[src*="inline-menu.html"]')
  await menu.getByRole("menuitem").filter({ hasText: username }).click()
  await expect
    .poll(() => local.locator("#password").inputValue())
    .toBe(password)
  expect(await local.locator("#username").inputValue()).toBe(username)
  await menu.owner().waitFor({ state: "detached" })

  await page.bringToFront()
  const rows = page.locator("[data-activity-row]")
  const fill = rows.filter({ hasText: /\[background\/page\]\s+fill\s+#/ })
  const close = rows
    .filter({ hasText: "content.closeMenu" })
    .filter({ hasText: "hasMenuToken=true" })
    .first()
  await page.getByRole("button", { name: "All fields", exact: true }).click()
  await close.filter({ hasText: "dismissed=" }).waitFor()
  await fill.waitFor()
  await toggle.click()
  await expect.poll(() => toggle.getAttribute("aria-pressed")).toBe("false")
  expect(await local.locator("body").getAttribute("data-submitted")).toBeNull()
  expect(await fill.textContent()).toContain(username)
  expect(await fill.textContent()).toContain(host)
  expect(await fill.textContent()).not.toContain(password)

  const details = page.locator("section pre")
  await fill.click()
  const inspector = page.getByRole("region", { name: "Details" })
  expect(await inspector.textContent()).toContain("[PASSWORD]")
  expect(await inspector.textContent()).toContain(username)
  expect(await inspector.textContent()).not.toContain(password)
  await capture(page, "fill")
  await inspector.getByRole("tab", { name: "JSON" }).click()
  const fillJson = (await details.textContent()) ?? ""
  expect(JSON.parse(fillJson)).toMatchObject({
    channel: "page",
    operation: "fill",
    status: "ok",
    host,
    params: { username, password: "[PASSWORD]", autoSubmit: false, origin },
  })
  expect(fillJson).not.toContain(password)
  await close.click()
  await inspector.getByRole("tab", { name: "JSON" }).click()
  const closeJson = (await details.textContent()) ?? ""
  const closed = JSON.parse(closeJson)
  expect(closed).toMatchObject({
    operation: "content.closeMenu",
    status: "ok",
    params: { hasMenuToken: true },
    result: { dismissed: expect.any(Boolean) },
  })
  expect(closed.params).not.toHaveProperty("token")
  // Menu tokens are UUIDs. The test never needs to read a live token.
  const uuid = /[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/i
  expect(closeJson).not.toMatch(uuid)

  const report = await copyReport(page)
  const exported = JSON.parse(report).entries
  expect(exported).toContainEqual(
    expect.objectContaining({
      operation: "content.closeMenu",
      params: expect.objectContaining({ hasMenuToken: true }),
      result: expect.objectContaining({ dismissed: closed.result.dismissed }),
    }),
  )
  expect(exported).toContainEqual(
    expect.objectContaining({
      operation: "fill",
      site: expect.stringMatching(/^site-\d+$/),
      params: expect.objectContaining({
        username: "[USERNAME]",
        password: "[PASSWORD]",
      }),
    }),
  )
  await page.getByRole("button", { name: "Copy log", exact: true }).click()
  const lines = await page.locator("body").getAttribute("data-report")
  expect(lines).toContain("[background/page] fill")
  const file = page.waitForEvent("download")
  await page.getByRole("button", { name: "Download log", exact: true }).click()
  const log = await file
  expect(log.suggestedFilename()).toMatch(/^keyward-[0-9.TZ-]+\.log$/)
  expect(await readFile(await log.path(), "utf8")).toBe(lines)
  await page.getByRole("button", { name: "Preview report" }).click()
  const json = page.waitForEvent("download")
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Download JSON" })
    .click()
  const attachment = await json
  expect(attachment.suggestedFilename()).toMatch(/^keyward-[0-9.TZ-]+\.json$/)
  expect(await readFile(await attachment.path(), "utf8")).toBe(report)
  for (const copy of [report, lines]) {
    expect(copy).toContain("[USERNAME]")
    expect(copy).toContain("[PASSWORD]")
    expect(copy).toContain("content.closeMenu")
    expect(copy).not.toMatch(uuid)
    for (const value of [host, username, password])
      expect(copy).not.toContain(value)
  }
})

it("follows an HTTP rejection back to the submitted form without sharing its values", async ({
  onTestFinished,
}) => {
  const site = await startTestSite()
  onTestFinished(() => site.close())
  const server = await startMockBitwarden()
  onTestFinished(() => server.close())
  server.reset({ ciphers: [] })
  const extension = await launchExtension()
  onTestFinished(() => extension.close())
  await extension.seedBitwarden({ server })
  const log = await openLog(extension)
  const page = await extension.context.newPage()
  await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
  await page.locator("#fail-user").fill(username)
  await page.locator("#fail-pass").fill(password)
  await page.locator("#submit-fail").click()
  await log.bringToFront()
  const search = log.getByRole("textbox", { name: "Filter activity" })
  await search.fill("op:submission.http http:401")
  const rows = log.locator("[data-activity-row]")
  await expect.poll(() => rows.count()).toBe(1)
  expect(await rows.textContent()).toContain("discarded submission")
  const failed = JSON.parse(await copyReport(log)).entries[0]
  expect(failed).toMatchObject({
    level: "WARN",
    parentId: expect.any(Number),
    httpStatus: 401,
  })
  await search.fill(`#${failed.parentId}`)
  await rows.filter({ hasText: "content.submitted" }).first().waitFor()
  const report = await copyReport(log)
  expect(report).toContain("submission.wait")
  expect(report).toContain("submission.http")
  for (const value of [username, password, "/login", site.origin, ".ts ·"])
    expect(report).not.toContain(value)
})

it("traces a menu fill through vault access, document delivery and menu dismissal", async ({
  onTestFinished,
}) => {
  const site = await startTestSite()
  onTestFinished(() => site.close())
  const server = await startMockBitwarden()
  onTestFinished(() => server.close())
  const extension = await launchExtension()
  onTestFinished(() => extension.close())
  server.reset({
    ciphers: [
      {
        Id: "private-fill-id",
        Type: 1,
        Edit: true,
        Reprompt: 0,
        Name: server.encrypt(itemName),
        Login: {
          Username: server.encrypt(username),
          Password: server.encrypt(password),
          Uris: [{ Uri: server.encrypt(site.origin), Match: null }],
        },
      },
    ],
  })
  await extension.seedBitwarden({ server })
  const log = await openLog(extension)
  const page = await extension.context.newPage()
  page.setDefaultTimeout(6000)
  await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
  await page.locator("#username").click()
  const menu = page.frameLocator('iframe[src*="inline-menu.html"]')
  await clickOverlay(
    menu,
    menu.getByRole("menuitem").filter({ hasText: username }),
  )
  await expect.poll(() => page.locator("#username").inputValue()).toBe(username)
  expect(await page.locator("#password").inputValue()).toBe(password)
  await log.bringToFront()
  const search = log.getByRole("textbox", { name: "Filter activity" })
  await search.fill("op:content.openMenu")
  const opened = log.locator("[data-activity-row]").first()
  await opened.click()
  const details = log.getByRole("region", { name: "Details" })
  await details.waitFor()
  expect(await details.getByRole("heading").allTextContents()).toEqual([
    "Context",
    "Input",
    "Outcome",
  ])
  expect(await details.textContent()).toContain("Top frame")
  expect(await details.textContent()).toContain("Menu token")
  expect(await details.textContent()).not.toContain("fieldCount")
  await capture(log, "menu-detail")
  await search.fill("level:trace op:fill.deliver")
  await expect.poll(() => log.locator('[data-level="TRACE"]').count()).toBe(1)
  await search.fill("op:menu.fill")
  const rows = log.locator("[data-activity-row]")
  await expect.poll(() => rows.count()).toBe(1)
  const id = Number(await rows.getAttribute("data-activity-row"))
  await rows.click()
  await details.getByRole("button", { name: /vault.readCredential/ }).click()
  await expect.poll(() => search.inputValue()).toBe(`#${id}`)
  await rows.filter({ hasText: "menu.close" }).first().waitFor()
  const report = await copyReport(log)
  const chain = JSON.parse(report).entries
  const read = chain.find(
    (entry: { operation: string }) =>
      entry.operation === "vault.readCredential",
  )
  const item = chain.find(
    (entry: { operation: string }) => entry.operation === "account.pageItem",
  )
  expect(item).toMatchObject({
    parentId: read.id,
    status: "ok",
    level: "TRACE",
  })
  expect(chain).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        operation: "cache.open",
        parentId: item.id,
        status: "ok",
        level: "TRACE",
      }),
      expect.objectContaining({
        operation: "vault.readCredential",
        parentId: id,
        status: "ok",
      }),
      expect.objectContaining({ operation: "fill.deliver", parentId: id }),
      expect.objectContaining({
        operation: "fill",
        parentId: id,
        result: expect.objectContaining({ booleanResult: true }),
      }),
      expect.objectContaining({ operation: "menu.close", parentId: id }),
    ]),
  )
  for (const value of [username, password, "private-fill-id", site.origin])
    expect(report).not.toContain(value)
})
