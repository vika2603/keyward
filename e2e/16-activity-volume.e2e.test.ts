import { readFile } from "node:fs/promises"
import type { Page } from "playwright-core"
import { expect, it } from "vitest"
import type { ActivityUpdate, LogEntry } from "@/lib/diagnostics"
import { enableLogging } from "./enable-logging"
import { type ExtensionHarness, launchExtension } from "./harness"
import { documentLayoutFaults } from "./layout-faults"

const total = 20_000
const pageSize = 100

async function updateLog(
  page: Page,
  newest: number,
  count = 1,
  status: LogEntry["status"] = "ok",
) {
  const updates: LogEntry[] = Array.from({ length: count }, (_, i) => ({
    id: newest - i,
    startedAt: 1_700_000_000_000 + newest - i - total,
    channel: "match",
    source: "background",
    operation: "vault.match",
    status,
    ...(status !== "pending" && { result: { matches: 1 } }),
  }))
  await deliver(page, updates)
}

async function deliver(page: Page, updates: LogEntry[]) {
  await page.evaluate((detail) => {
    window.dispatchEvent(new CustomEvent("test-activity", { detail }))
  }, updates)
}

async function captureLog(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  expect(await page.evaluate(documentLayoutFaults), name).toEqual([])
  if (process.env.KEYWARD_UI_SHOTS_DIR)
    await page.screenshot({
      path: `${process.env.KEYWARD_UI_SHOTS_DIR}/diagnostics-${name}.png`,
      fullPage: true,
    })
}

async function openLog(
  extension: ExtensionHarness,
  recording: boolean,
  theme = "light",
) {
  await extension.clearStorage({ appleEnabled: false, language: "en", theme })
  const settings = await enableLogging(extension)
  await settings.close()
  const page = await extension.context.newPage()
  page.setDefaultTimeout(8000)
  await page.setViewportSize({ width: 1440, height: 900 })

  // Supply the first port snapshot in the page. No vault, native helper or HTTP traffic.
  await page.addInitScript(
    ({ count, recording: active }) => {
      if (location.pathname !== "/options.html") return
      const { runtime } = (
        globalThis as unknown as {
          chrome: {
            runtime: { connect: (options: { name: string }) => unknown }
          }
        }
      ).chrome
      const connect = runtime.connect.bind(runtime)
      runtime.connect = (options) => {
        if (options?.name !== "extension-activity") return connect(options)
        const entries = Array.from(
          { length: count },
          (_, index): LogEntry => ({
            id: count - index,
            startedAt: 1_700_000_000_000 - index,
            durationMs: index % 50,
            channel: "match",
            source: "background",
            operation: "vault.match",
            status: "ok",
            host:
              index === count - 1
                ? "oldest.example.test"
                : "recent.example.test",
            result: { matches: index % 4 },
          }),
        )
        const usage = { limitMb: 5, bytesUsed: count * 240 }
        type Listener = (update: ActivityUpdate) => void
        let receive: Listener | undefined
        const append = (event: Event) => {
          const added = (event as CustomEvent<LogEntry[]>).detail
          const dropped = (added[0]?.id ?? count) - count
          receive?.({
            ...usage,
            recording: active,
            entries: added,
            dropped,
            oldestId: dropped + 1,
          })
        }
        window.addEventListener("test-activity", append)
        return {
          onMessage: {
            addListener(listener: Listener) {
              receive = listener
              queueMicrotask(() =>
                receive?.({ ...usage, recording: active, entries, dropped: 0 }),
              )
            },
            removeListener() {
              receive = undefined
            },
          },
          onDisconnect: { addListener() {}, removeListener() {} },
          postMessage(action: string) {
            if (action === "clear")
              receive?.({
                ...usage,
                bytesUsed: 0,
                recording: active,
                entries: [],
                dropped: 0,
              })
          },
          disconnect() {
            window.removeEventListener("test-activity", append)
            receive = undefined
          },
        }
      }
      // Count the serialized entries in the renderer. Never touch the system clipboard.
      Object.defineProperty(navigator.clipboard, "writeText", {
        configurable: true,
        value: async (report: string) => {
          const json = report.startsWith("{")
          const size = json
            ? JSON.parse(report).entries.length
            : report.split("\n").length
          document.body.dataset.copiedCount = `${json ? "json" : "text"}:${size}`
          document.body.dataset.containsSite = String(
            report.includes(".example.test"),
          )
        },
      })
    },
    { count: total, recording },
  )

  await page.goto(extension.extensionUrl("options.html#diagnostics"))
  await page
    .getByText(`${total - pageSize + 1}–${total} / ${total}`, { exact: true })
    .waitFor()
  expect(
    await page.evaluate(() => Object.hasOwn(navigator.clipboard, "writeText")),
  ).toBe(true)
  return page
}

it("searches 20,000 entries while bounding the log and preview and copying all matches", async ({
  onTestFinished,
}) => {
  const extension = await launchExtension({ showsScrollbars: true })
  onTestFinished(() => extension.close())
  const page = await openLog(extension, false)
  const settings = page.getByRole("button", { name: "Log settings" })
  await settings.click()
  await page.getByRole("combobox", { name: "Size limit" }).click()
  await page.getByRole("option", { name: "1 MiB", exact: true }).click()
  await page.getByText(/permanently remove the oldest/).waitFor()
  await page.getByText(/About 4,369 entries/).waitFor()
  await captureLog(page, "log-settings-trim")
  await page.getByRole("button", { name: "Cancel", exact: true }).click()
  expect(await settings.textContent()).toContain("/ 5 MiB")
  const rows = page.locator("[data-activity-row]")
  const search = page.getByRole("textbox", { name: "Filter activity" })
  const copy = page.getByRole("button", { name: "Copy report", exact: true })
  const copiedCount = () =>
    page.locator("body").getAttribute("data-copied-count")
  await expect.poll(() => rows.count()).toBe(pageSize)
  expect(await rows.first().textContent()).toContain(
    `#${total - pageSize + 1} ·`,
  )
  await rows.last().scrollIntoViewIfNeeded()
  expect(await rows.last().textContent()).toContain(`#${total} ·`)
  await page.getByRole("button", { name: "Previous page" }).click()
  expect(await rows.last().textContent()).toContain(`#${total - pageSize} ·`)
  await page.getByRole("button", { name: "Follow latest" }).click()
  expect(await rows.last().textContent()).toContain(`#${total} ·`)
  expect(await rows.count()).toBe(pageSize)

  await search.fill("oldest.example.test")
  await expect.poll(() => rows.count()).toBe(1)
  expect(await rows.textContent()).toContain("#1 ·")
  await copy.click()
  await expect.poll(copiedCount).toBe("json:1")
  const filtered = page.waitForEvent("download")
  await page.getByRole("button", { name: "Download log" }).click()
  const single = await readFile(await (await filtered).path(), "utf8")
  expect(single.split("\n")).toHaveLength(1)
  expect(single).toContain("#1 ·")
  expect(single).not.toContain("example.test")

  await search.fill("")
  await expect.poll(() => rows.count()).toBe(pageSize)
  await page
    .getByRole("button", { name: "Preview report", exact: true })
    .click()
  const dialog = page.getByRole("dialog")
  const preview = dialog.locator("pre")
  await preview.waitFor()
  expect(
    await preview.evaluate(
      (block) => JSON.parse(block.textContent ?? "").entries.length,
    ),
  ).toBe(pageSize)
  await dialog.getByRole("button", { name: "Copy report", exact: true }).click()
  await expect.poll(copiedCount).toBe(`json:${total}`)
  expect(await page.locator("body").getAttribute("data-contains-site")).toBe(
    "false",
  )
  await dialog.getByRole("button", { name: "Text", exact: true }).click()
  await expect
    .poll(() =>
      preview.evaluate((block) => block.textContent?.split("\n").length),
    )
    .toBe(pageSize)
  expect(await preview.textContent()).not.toContain(".example.test")
  await dialog.getByRole("button", { name: "Copy log", exact: true }).click()
  await expect.poll(copiedCount).toBe(`text:${total}`)
  const all = page.waitForEvent("download")
  await dialog.getByRole("button", { name: "Download log" }).click()
  const contents = await readFile(await (await all).path(), "utf8")
  expect(contents.split("\n")).toHaveLength(total)
  expect(contents).not.toContain("example.test")
  expect(await page.locator("body").getAttribute("data-contains-site")).toBe(
    "false",
  )
})

it("holds the visible log during eviction and resumes following in either order", async ({
  onTestFinished,
}) => {
  const extension = await launchExtension({ showsScrollbars: true })
  onTestFinished(() => extension.close())
  const page = await openLog(extension, true)
  const rows = page.locator("[data-activity-row]")
  const resume = page.getByRole("button", { name: /Resume following/ })
  const checkWindow = async (first: number, last: number) => {
    await expect.poll(() => rows.count()).toBe(pageSize)
    await expect.poll(() => rows.first().textContent()).toContain(`#${first} ·`)
    await expect.poll(() => rows.last().textContent()).toContain(`#${last} ·`)
  }

  await checkWindow(total - pageSize + 1, total)
  await page.getByRole("button", { name: "Pause scrolling" }).click()
  await resume.waitFor()
  const paused = await rows.allTextContents()
  const newest = total + 2
  await updateLog(page, newest, 2)
  await page.getByText(/2 new/).first().waitFor()
  await captureLog(page, "paused")
  expect(await rows.allTextContents()).toEqual(paused)
  await resume.click()
  await checkWindow(newest - pageSize + 1, newest)
  await page
    .getByText(`${total - pageSize + 1}–${total} / ${total}`, { exact: true })
    .waitFor()

  await page.getByRole("button", { name: "Newest last" }).click()
  await page.getByRole("button", { name: "Newest first" }).waitFor()
  await checkWindow(newest, newest - pageSize + 1)
  await page.getByRole("button", { name: "Next page" }).click()
  await checkWindow(newest - pageSize, newest - 2 * pageSize + 1)
  await page.getByRole("button", { name: "Follow latest" }).click()
  await checkWindow(newest, newest - pageSize + 1)

  await page.getByRole("button", { name: "Clear log" }).click()
  await page.getByText("Waiting for activity", { exact: true }).waitFor()
  expect(await rows.count()).toBe(0)
  expect(
    await page
      .getByRole("button", { name: "Stop recording" })
      .getAttribute("aria-pressed"),
  ).toBe("true")
})

it("detects the latest edge in both directions but never overrides a manual pause", async ({
  onTestFinished,
}) => {
  const extension = await launchExtension({ showsScrollbars: true })
  onTestFinished(() => extension.close())
  const page = await openLog(extension, true)
  const list = page.getByRole("region", { name: "Activity log" })
  const rows = list.locator("[data-activity-row]")
  const jump = page.getByRole("button", { name: "Follow latest" })
  const pause = page.getByRole("button", { name: "Pause scrolling" })
  const resume = page.getByRole("button", { name: "Resume following" })
  const top = () => list.evaluate((el) => el.getBoundingClientRect().top)
  let latest = total
  for (const reversed of [false, true]) {
    if (reversed)
      await page.getByRole("button", { name: "Newest last" }).click()
    const newest = reversed ? rows.first() : rows.last()
    const currentId = () => newest.getAttribute("data-activity-row")
    const distance = () =>
      list.evaluate(
        (el, first) =>
          first
            ? el.scrollTop
            : el.scrollHeight - el.clientHeight - el.scrollTop,
        reversed,
      )
    const toLatest = () =>
      list.evaluate((el, first) => {
        el.scrollTop = first ? 0 : el.scrollHeight
      }, reversed)
    const away = async () => {
      await list.hover()
      await page.mouse.wheel(0, reversed ? 360 : -360)
      await jump.waitFor()
      await expect.poll(distance).toBeGreaterThan(200)
    }
    await expect.poll(distance).toBeLessThanOrEqual(2)
    const before = await top()
    await away()
    const offset = await distance()
    await updateLog(page, ++latest)
    await jump.filter({ hasText: "1 new" }).waitFor()
    expect(await currentId()).toBe(String(latest - 1))
    expect(await distance()).toBe(offset)
    expect(await top()).toBe(before)
    if (!reversed) await captureLog(page, "reading")
    await toLatest()
    await expect.poll(currentId).toBe(String(latest))
    await jump.waitFor({ state: "hidden" })
    await expect.poll(distance).toBeLessThanOrEqual(2)

    // Pause during an automatic hold. Scrolling, resizing and new events
    // must all leave the same immutable window in place.
    await away()
    await updateLog(page, ++latest)
    await jump.filter({ hasText: "1 new" }).waitFor()
    await pause.click()
    await resume.waitFor()
    expect(await top()).toBe(before)
    await toLatest()
    await page.setViewportSize({ width: 880, height: 720 })
    await updateLog(page, ++latest)
    await page.getByText("2 new", { exact: true }).waitFor()
    expect(await currentId()).toBe(String(latest - 2))
    await page.setViewportSize({ width: 1440, height: 900 })
    await resume.click()
    await expect.poll(currentId).toBe(String(latest))
    await expect.poll(distance).toBeLessThanOrEqual(2)
    await pause.waitFor()
  }
  // A completion can arrive without adding an entry.
  await updateLog(page, ++latest, 1, "pending")
  await rows.first().filter({ hasText: "Waiting for response" }).waitFor()
  await pause.click()
  await updateLog(page, latest)
  await page.getByText("1 updated", { exact: true }).waitFor()
  expect(await rows.first().textContent()).toContain("Waiting for response")
  await page.setViewportSize({ width: 390, height: 844 })
  await captureLog(page, "paused-narrow")
  await resume.click()
  await expect.poll(() => rows.first().textContent()).toContain("1 match")
  await pause.click()
  await page.getByRole("button", { name: "Clear log" }).click()
  await page.getByText("Waiting for activity", { exact: true }).waitFor()
  expect(await pause.isDisabled()).toBe(true)
})

it("keeps messages inline and only shows field groups that have content", async ({
  onTestFinished,
}) => {
  const extension = await launchExtension({ showsScrollbars: true })
  onTestFinished(() => extension.close())
  const page = await openLog(extension, true, "dark")
  const event: LogEntry = {
    id: total + 2,
    startedAt: 1_700_000_000_002,
    level: "DEBUG",
    operation: "sync.unchanged",
    status: "event",
    source: "bitwarden",
    channel: "worker",
  }
  await deliver(page, [
    {
      ...event,
      id: total + 3,
      operation: "vault.revisionDate",
      channel: "http",
      status: "ok",
      result: { headersMs: 0 },
      httpStatus: 200,
    },
    event,
    {
      ...event,
      id: total + 1,
      operation: "popup.search",
      channel: "runtime",
      source: "popup",
      status: "ok",
      params: { query: "", hasQuery: false },
      result: {},
    },
  ])
  const rows = page.locator("[data-activity-row]")
  const message = rows.filter({ hasText: "sync.unchanged" })
  const following = rows.filter({ hasText: "vault.revisionDate" })
  const first = rows.filter({ hasText: "popup.search" })
  const inspector = page.getByRole("region", { name: "Details" })
  await message.waitFor()
  await message.hover()
  const json = page.getByRole("button", { name: "View JSON" })
  await expect
    .poll(() =>
      json.evaluate(
        (el) => el.parentElement && getComputedStyle(el.parentElement).opacity,
      ),
    )
    .toBe("1")
  const nextTop = () =>
    following.evaluate((el) => el.getBoundingClientRect().top)
  const before = await nextTop()
  await message.click()
  expect(await inspector.count()).toBe(0)
  expect(await nextTop()).toBe(before)
  await captureLog(page, "event-inline")
  await deliver(page, [
    {
      ...event,
      id: total + 4,
      operation: "sync.joined",
      params: {},
      parentId: total + 3,
    },
  ])
  await rows.filter({ hasText: "sync.joined" }).waitFor()
  expect(
    await page.getByRole("button", { name: "Follow latest" }).count(),
  ).toBe(0)
  const actions = message.locator("..")
  await message.hover()
  await actions.getByRole("button", { name: "Copy entry" }).click()
  await expect
    .poll(() => page.locator("body").getAttribute("data-copied-count"))
    .toBe("text:1")
  await actions.getByRole("button", { name: "View JSON" }).click()
  const raw = await inspector.locator("pre").textContent()
  expect(JSON.parse(raw ?? "")).toMatchObject({
    operation: "sync.unchanged",
    status: "event",
  })
  expect(await inspector.getByRole("tab").count()).toBe(0)
  await page.keyboard.press("Escape")
  await inspector.waitFor({ state: "hidden" })

  await following.click()
  expect(await inspector.getByRole("heading").allTextContents()).toEqual([
    "Outcome",
    "Steps",
  ])
  expect(await inspector.getByText("0", { exact: true }).count()).toBe(1)
  await first.click()
  expect(await inspector.getByRole("heading").allTextContents()).toEqual([
    "Input",
  ])
  expect(await inspector.locator("dd").allTextContents()).toEqual([
    '""',
    "false",
  ])
  await page.setViewportSize({ width: 390, height: 844 })
  await captureLog(page, "event-narrow")
  expect(await page.getByText("No fields recorded").count()).toBe(0)
})

it("inspects timings across all pages and folds repeated events without dropping report rows", async ({
  onTestFinished,
}) => {
  const extension = await launchExtension()
  onTestFinished(() => extension.close())
  const page = await openLog(extension, true)
  const timings = page.getByRole("button", { name: "Operation timings" })
  await timings.click()
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("button", { name: /vault.match/ }).waitFor()
  expect((await dialog.locator("tbody td").allTextContents()).slice(1)).toEqual(
    ["20000", "0", "24", "47", "49"],
  )
  await page.setViewportSize({ width: 390, height: 844 })
  await captureLog(page, "timings-narrow")
  await dialog.getByRole("button", { name: /vault.match/ }).click()
  const search = page.getByRole("textbox", { name: "Filter activity" })
  await expect
    .poll(() => search.inputValue())
    .toBe("op:vault.match source:background")
  await page.getByRole("button", { name: "Reset filters" }).click()
  await page.setViewportSize({ width: 1440, height: 900 })
  await deliver(
    page,
    [3, 2, 1].map((i) => ({
      id: total + i,
      startedAt: 1700000000000 + i,
      channel: "worker",
      level: "DEBUG",
      source: "bitwarden",
      operation: "sync.unchanged",
      status: "event",
    })),
  )
  await search.fill("op:sync.unchanged")
  const rows = page.locator("[data-activity-row]")
  await expect.poll(() => rows.count()).toBe(3)
  const fold = page.getByRole("button", { name: "Fold repeated entries" })
  await fold.click()
  await expect.poll(() => rows.count()).toBe(1)
  expect(await rows.textContent()).toContain("×3")
  await page.getByRole("button", { name: "Copy report", exact: true }).click()
  await expect
    .poll(() => page.locator("body").getAttribute("data-copied-count"))
    .toBe("json:3")
  await fold.click()
  await expect.poll(() => rows.count()).toBe(3)
  await rows.first().hover()
  await page.getByRole("button", { name: "View JSON" }).first().click()
  const details = page.getByRole("region", { name: "Details" })
  await details.waitFor()
  expect((await details.textContent())?.includes("vault-cache.ts")).toBe(
    process.env.KEYWARD_DEBUG === "1",
  )
})
