import type { Locator, Page } from "playwright-core"
import { describe, expect, vi } from "vitest"
import { Cmd } from "@/lib/providers/apple/protocol"
import { it } from "./fixtures"
import { type ExtensionHarness, restartWorker } from "./harness"
import { layoutCapture } from "./layout-faults"
import {
  buttonNamed,
  byRole,
  exactText,
  expectCount,
  expectFocus,
  named,
} from "./locators"
import { MockPasswordsHelper, PAIRING_CODE } from "./mock-passwords-helper"

const debug = process.env.KEYWARD_DEBUG === "1"

function methodMenu(page: Page) {
  return named(page, "combobox", /^(Method|方法)$/)
}

async function selectMethod(page: Page, name: string) {
  await methodMenu(page).click()
  await byRole(page, "option", name).click()
}

async function checkAdvancedRow(page: Page) {
  const method = await methodMenu(page).boundingBox()
  const advanced = await buttonNamed(
    page,
    /^(Advanced|高级选项)$/,
  ).boundingBox()
  if (!method || !advanced) throw new Error("Missing request controls")
  expect(method.height).toBe(32)
  expect(advanced.x).toBeCloseTo(method.x)
  expect(advanced.y).toBeGreaterThan(method.y + method.height)
}

async function setUrlMode(page: Page, mode: string) {
  const advanced = buttonNamed(page, /^(Advanced|高级选项)$/)
  if ((await advanced.getAttribute("aria-expanded")) !== "true")
    await advanced.click()
  await named(
    page,
    "combobox",
    /^(Top-level url mode|外层 url 发送方式)$/,
  ).click()
  await named(page, "option", mode).click()
}

// Capture only the test page's copy action, leaving the system clipboard alone.
async function copyRecord(button: Locator) {
  const page = button.page()
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      value: async (value: string) => {
        document.body.dataset.copied = value
      },
    })
  })
  await button.click()
  return page.locator("body").getAttribute("data-copied")
}

const capture = layoutCapture("protocol")

it.skipIf(debug)(
  "falls back to the vaults page without a debug entry in a release",
  async ({ extension }) => {
    await extension.clearStorage()
    const page = await extension.openExtensionPage("options.html#debug")
    await named(page, "heading", "Vaults").waitFor({ timeout: 4000 })
    expect(await page.locator('a[href="#debug"]').count()).toBe(0)
  },
)

it.runIf(debug)(
  "checks the helper without prompting, pairs on demand, and cancels just the active exchange",
  async ({ extension, helper }) => {
    await extension.clearStorage({
      appleEnabled: true,
      language: "zh-CN",
      theme: "light",
    })
    const page = await extension.openExtensionPage("options.html#debug", {
      timeout: 4000,
    })
    const button = (name: string) => buttonNamed(page, name)
    const method = methodMenu(page)
    const transport = named(page, "combobox", "传输方式")
    const command = page.getByLabel("命令号", { exact: true })
    const body = page.locator("textarea")
    const log = page
      .locator('[data-slot="collapsible"]')
      .filter({ has: page.locator("code") })
      .first()
    const start = button("开始配对")
    const send = button("发送")
    await start.waitFor()
    expect(helper.pairingMessages).toBe(0)
    expect(
      await page.locator('nav [aria-current="page"]').allTextContents(),
    ).toEqual(["协议调试"])
    expect(await send.isDisabled()).toBe(true)
    await page.setViewportSize({ width: 1440, height: 900 })
    await capture(page, "unpaired")
    const advanced = button("高级选项")
    expect(await advanced.getAttribute("aria-expanded")).toBe("false")
    for (const name of ["命令号", "QID", "Helper 消息 url"]) {
      expect(await page.getByLabel(name, { exact: true }).isVisible()).toBe(
        false,
      )
    }
    await checkAdvancedRow(page)
    const formValues = named(page, "textbox", "值")
    const formAct = formValues.nth(0)
    const formUrl = formValues.nth(1)
    await button("ACT · 说明").hover()
    const actionHint = page.getByText(/操作编号。模板用/)
    await actionHint.waitFor()
    await capture(page, "field-help")
    await advanced.hover()
    await actionHint.waitFor({ state: "hidden" })
    await advanced.click()
    expect(await command.inputValue()).toBe("4")
    await button("Helper 消息 url · 说明").press("Enter")
    await page.getByText(/跟随时使用当前 body.URL/).waitFor()
    await capture(page, "url-help-zh")
    await page.keyboard.press("Escape")
    await page.getByText(/跟随时使用当前 body.URL/).waitFor({ state: "hidden" })
    expect(await button("格式化").count()).toBe(0)
    expect(await formAct.inputValue()).toBe("5")
    await formUrl.fill("form.example.test")
    const outer = named(page, "textbox", "Helper 消息 url")
    expect(await outer.inputValue()).toBe("form.example.test")
    expect(await outer.isEditable()).toBe(false)
    await capture(page, "url-follow-zh")
    await button("JSON").click()
    expect(await body.inputValue()).toContain("form.example.test")
    await body.fill('{"ACT":7,"URL":"json.example.test"}')
    expect(await outer.inputValue()).toBe("json.example.test")
    await button("表单").click()
    expect(await formAct.inputValue()).toBe("7")
    expect(await formUrl.inputValue()).toBe("json.example.test")
    await method.click()
    await capture(page, "methods-zh")
    await named(page, "option", /CmdSetIconNTitle/).click()
    expect(await advanced.getAttribute("aria-expanded")).toBe("false")
    await advanced.click()
    expect(await command.inputValue()).toBe("3")
    await advanced.click()
    await send.click()
    await log
      .getByText(/UnknownPage/)
      .first()
      .waitFor()
    await selectMethod(page, "Hello")
    await page.getByText(/当前消息没有字段，可直接发送/).waitFor()
    await send.click()
    await named(log, "heading", /macOS 26\.0 · 自动强密码标记 1/).waitFor()
    await capture(page, "hello-zh")
    await button("助手通知").click()
    const notifications = byRole(page, "dialog", "助手通知")
    helper.notify({ cmd: Cmd.OneTimeCodeAvailable })
    await notifications.getByText("有可用的验证码").waitFor()
    await capture(page, "notifications-zh")
    await page.keyboard.press("Escape")
    expect(helper.pairingMessages).toBe(0)
    await start.click()
    await button("取消配对").click()
    await start.click()
    const pin = page.getByLabel("配对码", { exact: true })
    await capture(page, "pairing")
    await pin.fill(PAIRING_CODE)
    await pin.press("Enter")
    await button("锁定").waitFor()
    expect(await log.textContent()).not.toContain(PAIRING_CODE)
    expect(await log.textContent()).toContain("••••••")
    const copied = await copyRecord(byRole(log, "button", "复制请求和结果"))
    expect(copied).not.toContain(PAIRING_CODE)
    expect(JSON.parse(copied ?? "null")).toMatchObject({
      request: { code: "••••••" },
      response: { phase: "paired" },
      status: "success",
    })
    await selectMethod(page, "CmdGetLoginNames4URL")
    await button("JSON").click()
    await body.fill('{"bad":')
    await button("表单").click()
    await page.getByText("请检查 JSON 语法。").waitFor()
    expect(await body.inputValue()).toBe('{"bad":')
    expect(await button("JSON").getAttribute("aria-pressed")).toBe("true")
    await send.click()
    await page.getByText("请检查 JSON 语法。").waitFor()
    expect(helper.queries).toEqual([])
    await button("重置模板").click()
    await body.press("Control+Enter")
    await log
      .getByText(/STATUS/)
      .first()
      .waitFor()
    expect(await log.locator("code").count()).toBe(2)
    expect(await log.textContent()).toContain("CmdGetLoginNames4URL")
    expect(await log.locator(".hljs-attr").count()).toBeGreaterThan(0)
    expect(
      await buttonNamed(log, /4 · CmdGetLoginNames4URL/).textContent(),
    ).toContain("example.test")
    expect(
      await named(log, "heading", /响应 · STATUS 3 · 无匹配项/).count(),
    ).toBe(1)
    await capture(page, "response")
    const colors = await log
      .locator(".hljs-attr, .hljs-string, .hljs-number")
      .evaluateAll((tokens) =>
        tokens.map((token) => getComputedStyle(token).color),
      )
    expect(new Set(colors).size).toBe(3)
    await selectMethod(page, "CmdGetPassword4LoginName")
    expect(await advanced.getAttribute("aria-expanded")).toBe("false")
    await advanced.click()
    expect(await command.inputValue()).toBe("5")
    await advanced.click()
    const release = helper.holdReads()
    await send.click()
    await expect
      .poll(() => helper.queries.at(-1))
      .toBe(Cmd.GetPasswordForLoginName)
    await button("取消请求").click()
    await exactText(page, "已取消").waitFor()
    await capture(page, "cancelled")
    await send.click()
    await expect
      .poll(() => helper.queries.filter((cmd) => cmd === 5).length)
      .toBe(2)
    release()
    await log
      .getByText(/STATUS/)
      .first()
      .waitFor()
    expect(await exactText(page, "已取消").count()).toBe(1)
    expect(await button("锁定").isEnabled()).toBe(true)
    await selectMethod(page, "自定义命令")
    expect(await transport.textContent()).toContain("加密查询")
    expect(await method.textContent()).toContain("自定义命令")
    expect(await command.inputValue()).toBe("")
    await send.click()
    await page.getByText("命令号必须是非负整数。").waitFor()
    await command.fill("41")
    const qid = page.getByLabel("QID", { exact: true })
    for (let attempt = 0; attempt < 2; attempt++) {
      await advanced.click()
      await qid.waitFor({ state: "hidden" })
      await send.click()
      await page.getByText("请输入 QID。").waitFor()
      await expectFocus(qid)
    }
    await qid.fill("CustomQuery")
    await body.fill('{"URL":"example.test","extra":true}')
    await button("格式化").click()
    expect(await body.inputValue()).toContain('  "extra": true')
    expect(await command.inputValue(), "after format").toBe("41")
    await capture(page, "custom-zh")
    const methodLabel = exactText(page, "方法")
    expect(
      await methodLabel.evaluate((label) => {
        const { x, y } = label.getBoundingClientRect()
        return label.contains(document.elementFromPoint(x + 2, y + 2))
      }),
    ).toBe(true)
    await selectMethod(page, "LaunchPasswordsApp")
    expect(await transport.count()).toBe(0)
    expect(await advanced.getAttribute("aria-expanded")).toBe("false")
    await capture(page, "launch-zh")
    expect(await named(page, "textbox", "字段名").inputValue()).toBe(
      "searchQueryURL",
    )
    await named(page, "textbox", "值").fill("https://example.test")
    await button("searchQueryURL · 说明").hover()
    await page.getByText(/可选的搜索网址/).waitFor()
    await capture(page, "launch-help-zh")
    await send.click()
    await exactText(page, "已发送").waitFor()
    await expect
      .poll(() => helper.launches)
      .toEqual([{ cmd: 13, searchQueryURL: "https://example.test" }])
    await capture(page, "launch-sent-zh")
    expect(await button("取消请求").count()).toBe(0)
    await formValues.fill("")
    await send.click()
    await expect.poll(() => helper.launches.at(-1)).toEqual({ cmd: 13 })
    await buttonNamed(log, /对比 #/).click()
    await exactText(log, "移除 searchQueryURL").waitFor()
    await capture(page, "comparison-zh")
    await selectMethod(page, "自定义命令")
    expect(await transport.textContent()).toContain("加密查询")
    expect(await command.inputValue()).toBe("41")
    await send.click()
    await log
      .getByText(/STATUS/)
      .first()
      .waitFor()
    expect(helper.queries.at(-1)).toBe(41)
    expect(await log.textContent()).toContain("CustomQuery")
    await button("清空").click()
    await button("锁定").click()
    await start.waitFor()
    expect(await send.isDisabled()).toBe(true)
  },
)

it.runIf(debug)(
  "fits narrow and wide layouts with long method names in dark mode",
  async ({ extension }) => {
    await extension.clearStorage({ theme: "dark" })
    const page = await extension.openExtensionPage("options.html#debug", {
      timeout: 4000,
    })
    await selectMethod(page, "CmdSetPassword4LoginName_URL")
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 840 })
      await capture(page, `dark-form-${width}`)
      await checkAdvancedRow(page)
      const send = await buttonNamed(page, "Send").boundingBox()
      expect(send && send.y + send.height).toBeLessThanOrEqual(840)
    }
    await byRole(page, "button", "Advanced").click()
    await buttonNamed(page, "JSON").click()
    expect(
      await page.getByLabel("Reply command", { exact: true }).inputValue(),
    ).toBe("4")
    for (const width of [1280, 1024, 800, 390]) {
      await page.setViewportSize({ width, height: 840 })
      await capture(page, `dark-${width}`)
      await checkAdvancedRow(page)
      const send = buttonNamed(page, "Send")
      expect(
        await send.evaluate((element) => {
          const bar = element.parentElement
          if (!bar) return false
          const rect = bar.getBoundingClientRect()
          return [0.25, 0.5, 0.75, 0.9].every((position) =>
            bar.contains(
              document.elementFromPoint(
                rect.left + position * rect.width,
                rect.top + rect.height / 2,
              ),
            ),
          )
        }),
        `Send bar at ${width}px`,
      ).toBe(true)
      expect(await page.locator("textarea").inputValue()).toContain("NPWD")
    }
  },
)

it.runIf(debug)(
  "recovers from an incorrect code, retains failed requests, and clears transient state on navigation",
  async ({ extension, helper }) => {
    await extension.clearStorage({ appleEnabled: true, theme: "dark" })
    const page = await extension.openExtensionPage("options.html#debug", {
      timeout: 4000,
    })
    const button = (name: string) => buttonNamed(page, name)
    const start = button("Start pairing")
    const pin = page.getByLabel("Pairing code", { exact: true })
    await start.click()
    await pin.waitFor()
    await expectFocus(pin)
    await pin.fill("00a0")
    expect(await button("Pair").isDisabled()).toBe(true)
    const incorrect = "000000"
    await pin.fill(incorrect)
    await pin.press("Enter")
    await start.waitFor()
    await exactText(page, "The code is not correct.").waitFor()
    expect(await page.locator("main").textContent()).not.toContain(incorrect)
    await start.click()
    await pin.fill(PAIRING_CODE)
    await pin.press("Enter")
    await button("Lock").waitFor()
    expect(await exactText(page, "The code is not correct.").count()).toBe(0)
    await button("Clear").click()
    await selectMethod(page, "CmdSetIconNTitle")
    const payload = named(page, "textbox", "Value")
    expect(await payload.evaluate((element) => element.tagName)).toBe(
      "TEXTAREA",
    )
    await button("Advanced").click()
    const timeout = page.getByLabel("Timeout (ms)", { exact: true })
    await timeout.fill("0")
    await button("Advanced").click()
    await timeout.waitFor({ state: "hidden" })
    await button("Send").click()
    await page.getByText(/Timeout must be between/).waitFor()
    expect(await timeout.getAttribute("aria-invalid")).toBe("true")
    await expectFocus(timeout)
    await page.getByLabel("Reply command", { exact: true }).fill("82")
    await timeout.fill("150")
    await byRole(page, "region", "Request preview")
      .getByText(/Reply 82 · Timeout 150 ms/)
      .waitFor()
    await button("Send").click()
    await page
      .getByText(/did not answer command/)
      .first()
      .waitFor()
    const parts = page.locator("main code")
    expect(await parts.count()).toBe(2)
    expect(
      await page.locator('code[data-direction="request"]').textContent(),
    ).toContain('"cmd": 3')
    await page.getByText(/Reply 82 · Timeout 150 ms/).waitFor()
    expect(
      await page.locator('code[data-direction="response"]').textContent(),
    ).toContain("apple.unavailable")
    await page.getByLabel("Timeout (ms)", { exact: true }).fill("10000")
    await button("Send").click()
    await button("Cancel request").click()
    await exactText(page, "Cancelled").waitFor()
    await capture(page, "dark-cancelled")
    await button("Send").click()
    await button("Cancel request").waitFor()
    await named(page, "link", "General").click()
    await named(page, "heading", "General").waitFor()
    await byRole(page, "link", "Protocol debug").click()
    await button("Lock").waitFor()
    await byRole(page, "region", "Request preview").waitFor()
    expect(helper.pairingMessages).toBe(4)
  },
)

it.runIf(debug)(
  "keeps unfinished edits and sends only the visible, validated form",
  async ({ extension, helper }) => {
    await extension.clearStorage({ appleEnabled: true, language: "zh-CN" })
    const page = await extension.openExtensionPage("options.html#debug", {
      timeout: 4000,
    })
    const button = (name: string) => buttonNamed(page, name)
    const input = (name: string) => named(page, "textbox", name)
    const keys = input("字段名")
    const values = input("值")
    const send = button("发送")
    await button("开始配对").click()
    const pin = page.getByLabel("配对码", { exact: true })
    await pin.fill(PAIRING_CODE)
    await pin.press("Enter")
    await button("锁定").waitFor()
    await button("清空").click()
    await values.first().fill("")
    expect(await send.isDisabled()).toBe(true)
    expect(await values.first().getAttribute("aria-invalid")).toBe("true")
    expect(await keys.first().getAttribute("aria-invalid")).toBeNull()
    await setUrlMode(page, "手动指定")
    await input("Helper 消息 url").fill("outer.example.test")
    await values.nth(1).fill("inner.example.test")
    await values.nth(1).press("Control+Enter")
    await button("JSON").click()
    expect(await button("表单").getAttribute("aria-pressed")).toBe("true")
    await selectMethod(page, "CmdSetIconNTitle")
    await selectMethod(page, "CmdGetLoginNames4URL")
    expect(await values.first().inputValue()).toBe("")
    expect(await page.getByRole("alert").textContent()).toBe("请输入有效数字。")
    await capture(page, "field-error")
    expect(helper.queries).toEqual([])
    await values.first().fill("5")
    await button("添加字段").click()
    await expectFocus(keys.last())
    expect(await page.getByRole("alert").count()).toBe(0)
    await keys.last().fill("ACT")
    await page.getByText("字段名不能重复。").waitFor()
    expect(await keys.last().getAttribute("aria-invalid")).toBe("true")
    await keys.last().fill("extra")
    await named(page, "combobox", "类型").last().click()
    await named(page, "option", "JSON").click()
    const nested = values.last()
    await nested.fill("[")
    await page.getByText("请检查 JSON 语法。").waitFor()
    expect(await send.isDisabled()).toBe(true)
    await nested.fill('[1, false, {"key": "test"}]')
    await button("JSON").click()
    const json = input("请求体")
    expect(JSON.parse(await json.inputValue())).toEqual({
      ACT: 5,
      URL: "inner.example.test",
      extra: [1, false, { key: "test" }],
    })
    await button("表单").click()
    expect(JSON.parse(await nested.inputValue())).toEqual([
      1,
      false,
      { key: "test" },
    ])
    await values.first().press("Meta+Enter")
    await exactText(page, "已收到").waitFor()
    expect(helper.queries).toEqual([Cmd.GetLoginNamesForUrl])
    const pair = page.locator("main code")
    expect(await pair.count()).toBe(2)
    expect(
      JSON.parse(
        (await page.locator('code[data-direction="request"]').textContent()) ??
          "null",
      ),
    ).toMatchObject({
      url: "outer.example.test",
      body: {
        ACT: 5,
        URL: "inner.example.test",
        extra: [1, false, { key: "test" }],
      },
    })
    await page.setViewportSize({ width: 1440, height: 1000 })
    await capture(page, "nested")
    expect(
      await page.locator('code[data-direction="request"]').evaluate((code) => {
        const block = code.parentElement
        return block && block.scrollHeight === block.clientHeight
      }),
    ).toBe(true)
    expect(await button("查看日志").isVisible()).toBe(false)
    await page.setViewportSize({ width: 390, height: 840 })
    await button("预览").click()
    await byRole(page, "heading", "请求预览").waitFor()
    await button("查看日志").click()
    const logHeading = named(page, "heading", /请求日志/)
    await logHeading.waitFor()
    expect(
      await logHeading.evaluate(
        (element) => element === document.activeElement,
      ),
    ).toBe(true)
    expect(new URL(page.url()).hash).toBe("#debug")
    await page.setViewportSize({ width: 1280, height: 840 })
    await button("删除字段").last().click()
    expect(await keys.count()).toBe(2)
    await values.first().fill("bad")
    await button("重置模板").click()
    expect(await values.first().inputValue()).toBe("5")
    expect(await page.getByRole("alert").count()).toBe(0)
    expect(await send.isEnabled()).toBe(true)
  },
)

it.runIf(debug)(
  "preserves every raw entry in the Chinese response and its copy",
  async ({ scrollableExtension: extension, onTestFinished }) => {
    const helper = await MockPasswordsHelper.install(extension)
    onTestFinished(() => helper.close())
    await extension.clearStorage({
      appleEnabled: true,
      language: "zh-CN",
      theme: "dark",
    })
    const page = await extension.openExtensionPage("options.html#debug", {
      timeout: 4000,
    })
    const button = (name: string) => buttonNamed(page, name)
    await button("开始配对").click()
    const pin = page.getByLabel("配对码", { exact: true })
    await pin.fill(PAIRING_CODE)
    await pin.press("Enter")
    await button("锁定").waitFor()
    await button("清空").click()
    const sites = ["example.test"]
    const response = {
      STATUS: 0,
      Entries: [
        { USR: "listed", PWD: "Not Included", sites },
        { USR: "empty", PWD: "", sites },
        { USR: "missing", sites },
        ...Array.from({ length: 4 }, (_, i) => ({
          USR: `demo-${i}`,
          PWD: null,
          sites,
        })),
      ],
    }
    const query = vi.spyOn(helper, "answerQuery").mockResolvedValue(response)
    await page.setViewportSize({ width: 1440, height: 900 })
    await button("发送").click()
    const raw = page.locator('code[data-direction="response"]')
    expect(JSON.parse((await raw.textContent()) ?? "null")).toEqual(response)
    expect(await byRole(page, "region", "PWD").count()).toBe(0)
    await capture(page, "pwd-zh")
    await page.setViewportSize({ width: 390, height: 780 })
    await raw.scrollIntoViewIfNeeded()
    await capture(page, "pwd-zh-narrow")
    const copied = await copyRecord(button("复制请求和结果"))
    expect(JSON.parse(copied ?? "null").response).toEqual(response)
    expect(query).toHaveBeenCalledOnce()
  },
)

describe.runIf(debug)("protocol editor scenarios", () => {
  let extension: ExtensionHarness
  let helper: MockPasswordsHelper
  let page: Page

  it.beforeEach(async ({ scrollableExtension, onTestFinished }) => {
    extension = scrollableExtension
    helper = await MockPasswordsHelper.install(extension)
    onTestFinished(() => helper.close())
    await extension.clearStorage({ appleEnabled: true, theme: "light" })
    page = await extension.openExtensionPage("options.html#debug")
    page.setDefaultTimeout(4000)
    await button("Start pairing").waitFor()
  })

  const button = (name: string) => buttonNamed(page, name)
  const input = (name: string) => named(page, "textbox", name)
  const logs = () =>
    page
      .locator('[data-slot="collapsible"]')
      .filter({ has: button("Copy request and result") })

  async function pair() {
    await button("Start pairing").click()
    const pin = page.getByLabel("Pairing code", { exact: true })
    await pin.fill(PAIRING_CODE)
    await pin.press("Enter")
    await button("Lock").waitFor()
    await button("Clear").click()
  }

  it("sends command 13 with no fields or a top-level search URL, with no invented reply", async () => {
    await selectMethod(page, "LaunchPasswordsApp")
    const preview = byRole(page, "region", "Request preview")
    const send = button("Send")
    await capture(page, "launch-optional")
    expect(await input("Field name").inputValue()).toBe("searchQueryURL")
    expect(await input("Value").inputValue()).toBe("")
    expect(
      JSON.parse((await preview.locator("code").textContent()) ?? "null"),
    ).toEqual({ cmd: 13 })
    await send.click()
    await expect
      .poll(() => helper.launches)
      .toEqual([{ cmd: Cmd.LaunchPasswordsApp }])
    await exactText(logs().first(), "Sent").waitFor()
    expect(await logs().first().locator("code").count()).toBe(1)

    const url = "https://192.0.2.15:8443/ui?view=demo&item=a%20b"
    await input("Value").fill(url)
    await button("Preview").click()
    expect(
      JSON.parse((await preview.locator("code").textContent()) ?? "null"),
    ).toEqual({ cmd: 13, searchQueryURL: url })
    expect(helper.launches).toHaveLength(1)
    await button("JSON").click()
    const json = input("Message fields")
    expect(JSON.parse(await json.inputValue())).toEqual({ searchQueryURL: url })
    await button("Form").click()
    await page.setViewportSize({ width: 1280, height: 780 })
    await send.click()
    await expect
      .poll(() => helper.launches.at(-1))
      .toEqual({ cmd: 13, searchQueryURL: url })
    await exactText(logs().first(), "Sent").waitFor()
    const shown = await logs().first().locator("code").textContent()
    expect(JSON.parse(shown ?? "null")).toEqual(helper.launches.at(-1))
    await button("Compare with #1").click()
    await exactText(logs().first(), "Added searchQueryURL").waitFor()
    await capture(page, "launch-search")
    const copied = await copyRecord(button("Copy request and result").first())
    const record = JSON.parse(copied ?? "null")
    expect(record).toMatchObject({
      request: helper.launches.at(-1),
      status: "sent",
    })
    expect(record).not.toHaveProperty("response")

    await button("Remove field").click()
    await button("JSON").click()
    expect(await json.inputValue()).toBe("{}")
    await json.fill('{"extra":false}')
    await button("searchQueryURL").click()
    expect(JSON.parse(await json.inputValue())).toEqual({
      extra: false,
      searchQueryURL: "https://example.test",
    })
    const custom = { searchQueryURL: "中文 测试", extra: false }
    await json.fill(JSON.stringify(custom))
    await button("Form").click()
    expect(await input("Field name").count()).toBe(2)
    await button("JSON").click()
    await send.click()
    await expect
      .poll(() => helper.launches.at(-1))
      .toEqual({ cmd: 13, ...custom })
    await button("Reset template").click()
    expect(await json.inputValue()).toBe("{}")
    expect(helper.launches).toHaveLength(3)
    expect(helper.pairingMessages).toBe(0)
    expect(helper.queries).toEqual([])
  })

  it("lists code accounts by frame URL and sends the selected username on a read", async () => {
    await pair()
    const query = vi.spyOn(helper, "answerQuery")
    const site = "example.test"
    helper.logins = ["first", "second"].map((username) => ({
      site,
      username,
      password: "fixture-only",
      code: "000000",
    }))
    const frameURLs = ["https://example.test/login"]
    await page.setViewportSize({ width: 1280, height: 840 })
    await selectMethod(page, "CmdGetOneTimeCodes")
    const key = input("Field name").last()
    expect(await key.inputValue()).toBe("frameURLs")
    await page.evaluate(() => document.fonts.ready)
    expect(
      await key.evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1)
    await button("Advanced").click()
    expect(
      await byRole(page, "combobox", "Top-level url mode").textContent(),
    ).toContain("Omit")
    await button("Advanced").click()
    await button("frameURLs · Help").press("Enter")
    await page.getByText(/Command 16 lists accounts/).waitFor()
    await page.keyboard.press("Escape")
    await button("Send").click()
    const latest = logs().first()
    const response = latest.locator('code[data-direction="response"]')
    await response.waitFor()
    expect(query.mock.calls).toEqual([
      [Cmd.GetOneTimeCodes, { ACT: 5, TYPE: "oneTimeCodes", frameURLs }],
    ])
    expect(
      JSON.parse((await response.textContent()) ?? "null").Entries,
    ).toEqual(
      helper.logins.map(({ username }) => ({
        username,
        domain: site,
        source: "totp",
      })),
    )
    await capture(page, "code-list")
    await selectMethod(page, "CmdDidFillOneTimeCode")
    expect(await input("Field name").last().inputValue()).toBe("username")
    await button("username · Help").press("Enter")
    await page.getByText(/For command 17/).waitFor()
    await page.keyboard.press("Escape")
    await input("Value").last().fill("second")
    await button("Send").click()
    await expectCount(logs(), 2)
    await response.waitFor()
    expect(query).toHaveBeenLastCalledWith(Cmd.DidFillOneTimeCode, {
      ACT: 2,
      TYPE: "oneTimeCodes",
      frameURLs,
      username: "second",
    })
  })

  it("follows the current URL, isolates manual overrides and preserves the sent request", async () => {
    await pair()
    await button("JSON").click()
    const outer = input("Top-level url")
    const body = input("Request body")
    const json = '{"URL":"inner.example.test", "ACT":5, "extra":[false,0]}'
    await body.fill(json)
    await button("Advanced").click()
    expect(await outer.inputValue()).toBe("inner.example.test")
    expect(await outer.isEditable()).toBe(false)
    expect(await body.inputValue()).toBe(json)
    expect(helper.queries).toEqual([])
    const preview = byRole(page, "region", "Request preview")
    expect(
      JSON.parse((await preview.locator("code").textContent()) ?? "null"),
    ).toMatchObject({ url: "inner.example.test", body: JSON.parse(json) })
    await capture(page, "advanced-follow")
    const timeout = input("Timeout (ms)")
    const initial = await timeout.inputValue()
    await timeout.fill("")
    await page
      .getByText("Complete the parameters to preview this request.")
      .waitFor()
    expect(await outer.inputValue()).toBe("inner.example.test")
    await timeout.fill(initial)
    await setUrlMode(page, "Enter manually")
    await outer.fill("outer.example.test")
    await button("Send").click()
    const first = logs().first()
    await first.getByText(/No matches/).waitFor()
    await first.getByText(/url ≠ body.URL/).waitFor()
    await byRole(first, "button", "Message to Helper · Help").click()
    await page.getByText(/encrypted body \(SMSG\)/).waitFor()
    await page.keyboard.press("Escape")
    await setUrlMode(page, "Omit")
    await button("Preview").click()
    await preview.waitFor()
    expect(
      JSON.parse((await preview.locator("code").textContent()) ?? "null"),
    ).toEqual({
      cmd: 4,
      qid: "CmdGetLoginNames4URL",
      body: JSON.parse(json),
    })
    await page.setViewportSize({ width: 390, height: 780 })
    await setUrlMode(page, "Follow body.URL")
    expect(await outer.inputValue()).toBe("inner.example.test")
    await setUrlMode(page, "Enter manually")
    expect(await outer.inputValue()).toBe("outer.example.test")
    await outer.fill("")
    expect(
      JSON.parse((await preview.locator("code").textContent()) ?? "null"),
    ).not.toHaveProperty("url")
    await capture(page, "url-omitted")
    await page.setViewportSize({ width: 1280, height: 760 })
    await button("Send").click()
    await first.getByText(/No matches/).waitFor()
    await buttonNamed(first, /Compare with/).click()
    await exactText(first, "Removed url").waitFor()
    await capture(page, "url-removed")
    const original = logs().last()
    await original.getByRole("button").first().click()
    expect(
      JSON.parse(
        (await original
          .locator('code[data-direction="request"]')
          .textContent()) ?? "null",
      ),
    ).toMatchObject({
      url: "outer.example.test",
      body: JSON.parse(json),
    })
    await setUrlMode(page, "Follow body.URL")
    await body.fill("{")
    expect(await outer.inputValue()).toBe("")
    await selectMethod(page, "CmdSetPassword4LoginName_URL")
    await body.fill('{"URL":"saved.example.test","NURL":"new.example.test"}')
    await button("Advanced").click()
    expect(
      await byRole(page, "combobox", "Top-level url mode").textContent(),
    ).toContain("Omit")
    expect(await outer.count()).toBe(0)
    expect(helper.queries).toEqual([4, 4])
    expect(helper.queryUrls).toEqual(["outer.example.test", undefined])
  })

  it("selects any method directly, restores each draft and compares repeated requests", async () => {
    await pair()
    await input("Value").nth(1).fill("first.example.test")
    expect(await button("Advanced").getAttribute("aria-expanded")).toBe("false")
    await button("Send").click()
    await logs()
      .first()
      .getByText(/No matches/)
      .waitFor()
    await methodMenu(page).click()
    await capture(page, "methods")
    await named(page, "option", /LaunchPasswordsApp/).click()
    await button("Advanced").click()
    expect(await input("Command").inputValue()).toBe("13")
    expect(await input("QID").count()).toBe(0)
    expect(await input("Timeout (ms)").count()).toBe(0)
    await input("Value").fill("https://second.example.test")
    await selectMethod(page, "CmdGetLoginNames4URL")
    expect(await input("Value").nth(1).inputValue()).toBe("first.example.test")
    await selectMethod(page, "CmdGetPassword4LoginName")
    await input("Value").last().fill("draft-only")
    await selectMethod(page, "CmdGetLoginNames4URL")
    expect(await input("Value").nth(1).inputValue()).toBe("first.example.test")
    await button("Remove field").first().click()
    await button("Restore ACT").click()
    expect(await input("Value").first().inputValue()).toBe("first.example.test")
    await input("Value").first().fill("third.example.test")
    await button("Send").click()
    await logs()
      .first()
      .getByText(/No matches/)
      .waitFor()
    await buttonNamed(logs().first(), /Compare with/).click()
    expect(helper.queryUrls).toEqual([
      "first.example.test",
      "third.example.test",
    ])
    await exactText(logs().first(), "body.URL").waitFor()
    await capture(page, "comparison")
    await logs().last().getByRole("button").first().click()
    await logs().last().locator("code").first().waitFor()
    await button("Preview").click()
    await button("Request log").click()
    expect(await logs().last().locator("code").first().isVisible()).toBe(true)
    expect(await exactText(logs().first(), "body.URL").isVisible()).toBe(true)
    await selectMethod(page, "LaunchPasswordsApp")
    expect(await input("Value").inputValue()).toBe(
      "https://second.example.test",
    )
    expect(helper.launches).toEqual([])
  })

  it("offers transport only for custom commands and isolates their drafts", async () => {
    const transport = named(page, "combobox", "Transport")
    const command = input("Command")
    async function selectTransport(name: string) {
      await transport.click()
      await named(page, "option", name).click()
      expect(await transport.textContent()).toContain(name)
    }

    expect(await transport.count()).toBe(0)
    await selectMethod(page, "LaunchPasswordsApp")
    expect(await transport.count()).toBe(0)
    await selectMethod(page, "Custom command")
    expect(await transport.textContent()).toContain("Post")
    await command.fill("43")
    for (const [kind, id] of [
      ["Query", "41"],
      ["Plain", "42"],
    ] as const) {
      await selectTransport(kind)
      expect(await command.inputValue()).toBe("")
      expect(await input("QID").count()).toBe(kind === "Query" ? 1 : 0)
      await command.fill(id)
    }
    await selectMethod(page, "CmdGetLoginNames4URL")
    expect(await transport.count()).toBe(0)
    await selectMethod(page, "Custom command")
    expect(await transport.textContent()).toContain("Plain")
    expect(await command.inputValue()).toBe("42")
    await selectTransport("Post")
    expect(await command.inputValue()).toBe("43")
    expect(await input("Timeout (ms)").count()).toBe(0)
    await selectTransport("Query")
    expect(await command.inputValue()).toBe("41")
  })

  it("keeps the method list and the selected method usable at 360px", async () => {
    await page.setViewportSize({ width: 360, height: 560 })
    await methodMenu(page).click()
    await capture(page, "methods-narrow")
    const options = page.getByRole("option")
    expect(await options.count()).toBe(9)
    await page.keyboard.press("End")
    await page.keyboard.press("ArrowUp")
    await page.keyboard.press("Enter")
    await button("Advanced").click()
    expect(await input("Command").inputValue()).toBe("13")
    expect(await input("Field name").inputValue()).toBe("searchQueryURL")
    await capture(page, "launch-narrow")
    const command = input("Command")
    await command.selectText()
    await page.keyboard.type("123")
    expect(await command.inputValue()).toBe("123")
    expect(
      await command.evaluate((field) => document.activeElement === field),
    ).toBe(true)
    expect(await methodMenu(page).textContent()).toContain("Custom command")
    const transport = byRole(page, "combobox", "Transport")
    expect(await transport.textContent()).toContain("Post")
    for (const control of [command, transport]) {
      expect(
        await control.evaluate((element) => {
          const { left, top, width, height } = element.getBoundingClientRect()
          return element.contains(
            document.elementFromPoint(left + width / 2, top + height / 2),
          )
        }),
        "The send bar must leave the focused command and its transport visible",
      ).toBe(true)
    }
    await capture(page, "custom-narrow")
    await button("Reset template").click()
    expect(await command.inputValue()).toBe("13")
    expect(await transport.count()).toBe(0)
  })

  it("separates unsolicited notifications from replies without retaining payloads", async () => {
    const bell = button("Helper notifications")
    await bell.click()
    const notices = byRole(page, "dialog", "Helper notifications")
    await notices.getByText("No notifications yet").waitFor()
    helper.notify({ cmd: 88, payload: "not an event" })
    helper.notify({ cmd: Cmd.OneTimeCodeAvailable, payload: "fixture-only" })
    await notices.getByText("OneTimeCodeAvailable").waitFor()
    expect(await notices.getByRole("listitem").count()).toBe(1)
    expect(await notices.textContent()).not.toContain("fixture-only")
    expect(await logs().count()).toBe(0)
    expect(helper.pairingMessages).toBe(0)
    await capture(page, "notifications")
    await page.keyboard.press("Escape")
    await selectMethod(page, "CmdSetIconNTitle")
    await button("Advanced").click()
    await input("Reply command").fill("15")
    await button("Send").click()
    await button("Cancel request").waitFor()
    helper.notify({ cmd: Cmd.OneTimeCodeAvailable })
    await expect.poll(() => bell.textContent()).toContain("2")
    await button("Cancel request").click()
    await exactText(logs().first(), "Cancelled").waitFor()
    for (let i = 0; i < 20; i++)
      helper.notify({ cmd: Cmd.OneTimeCodeAvailable })
    helper.notify({ cmd: Cmd.ReloginNeeded })
    helper.notify({ cmd: Cmd.PasswordsDisabled })
    await bell.click()
    await notices.getByText("PasswordsDisabled").waitFor()
    expect(await notices.getByRole("listitem").count()).toBe(20)
    expect(await notices.getByRole("listitem").nth(1).textContent()).toContain(
      "ReloginNeeded",
    )
    await page.setViewportSize({ width: 390, height: 640 })
    await capture(page, "notifications-narrow")
    await button("Clear notifications").click()
    await notices.getByText("No notifications yet").waitFor()
    expect(await logs().count()).toBe(1)
  })

  it("reconnects notifications after a worker restart without starting pairing", async () => {
    const other = await extension.openExtensionPage("options.html")
    await restartWorker(extension, other, extension.serviceWorker)
    await other.close()
    await page.bringToFront()
    await button("Helper notifications").click()
    await page.getByText("Notifications disconnected").waitFor()
    await button("Reconnect").click()
    await button("Reconnect").waitFor({ state: "hidden" })
    await page.keyboard.press("Escape")
    await button("Refresh status").click()
    await exactText(logs().first(), "Received").waitFor()
    helper.notify({ cmd: Cmd.OneTimeCodeAvailable })
    await button("Helper notifications").click()
    await exactText(page, "OneTimeCodeAvailable").waitFor()
    expect(helper.pairingMessages).toBe(0)
  })

  it("recovers from the helper disconnecting, without prompting for a new code", async () => {
    await pair()
    helper.disconnect()
    await page
      .getByText(/Helper unavailable/)
      .first()
      .waitFor()
    for (const method of [
      "CmdGetLoginNames4URL",
      "CmdSetIconNTitle",
      "LaunchPasswordsApp",
    ]) {
      await selectMethod(page, method)
      expect(await button("Send").isDisabled()).toBe(true)
    }
    await button("Refresh status").click()
    await button("Start pairing").waitFor()
    expect(helper.pairingMessages).toBe(2)
    await selectMethod(page, "CmdGetLoginNames4URL")
    expect(await button("Send").isDisabled()).toBe(true)
    await selectMethod(page, "Hello")
    await button("Send").click()
    const hello = logs().first()
    await named(
      hello,
      "heading",
      /macOS 26\.0 · Automatic strong passwords flag 1/,
    ).waitFor()
    const raw = await hello
      .locator('code[data-direction="response"]')
      .textContent()
    expect(JSON.parse(raw ?? "null")).toMatchObject({
      cmd: Cmd.Hello,
      capabilities: {
        supportsAutomaticStrongPasswords: 1,
        operatingSystem: { name: "macos" },
      },
    })
    await capture(page, "hello")
    expect(helper.pairingMessages).toBe(2)
    await pair()
    expect(helper.pairingMessages).toBe(4)
  })

  it("scrolls long requests and responses independently inside the two-column view", async () => {
    await selectMethod(page, "Hello")
    for (let i = 1; i <= 6; i++) {
      await button("Send").click()
      await expect.poll(() => logs().count()).toBe(i)
    }
    await exactText(logs().first(), "Received").waitFor()
    await selectMethod(page, "CmdGetPassword4LoginName")
    await button("Advanced").click()
    const overflow = () =>
      page.evaluate(() => {
        const root = document.documentElement
        return root.scrollHeight - root.clientHeight
      })
    for (const height of [900, 540, 360]) {
      await page.setViewportSize({ width: 1440, height })
      await expect.poll(overflow).toBe(0)
      await logs().last().scrollIntoViewIfNeeded()
      await button("Add field").scrollIntoViewIfNeeded()
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
      expect(
        await logs()
          .last()
          .evaluate((el) => el.getBoundingClientRect().bottom),
      ).toBeLessThanOrEqual(height)
    }
    await page.setViewportSize({ width: 390, height: 640 })
    await expect.poll(overflow).toBeGreaterThan(0)
    await logs().last().scrollIntoViewIfNeeded()
    await page.setViewportSize({ width: 1440, height: 768 })
    await expect.poll(overflow).toBe(0)
  })

  it("keeps send and cancel reachable across short split-view windows", async () => {
    await selectMethod(page, "CmdSetIconNTitle")
    await button("Advanced").click()
    await input("Reply command").fill("82")
    await input("Timeout (ms)").fill("60000")
    for (const [width, height] of [
      [1215, 540],
      [1216, 540],
      [1280, 480],
    ] as const) {
      await page.setViewportSize({ width, height })
      await page.evaluate(() => window.scrollTo(0, 0))
      for (const name of ["Send", "Cancel request"]) {
        const action = button(name)
        await action.waitFor()
        expect(
          await action.evaluate((element) => {
            const rect = element.getBoundingClientRect()
            return (
              rect.bottom <= innerHeight &&
              element.contains(
                document.elementFromPoint(
                  rect.left + rect.width / 2,
                  rect.top + rect.height / 2,
                ),
              )
            )
          }),
          `${name} at ${width}x${height}`,
        ).toBe(true)
        await action.click()
      }
      await exactText(logs().first(), "Cancelled").waitFor()
      await capture(page, `short-${width}`)
    }
    await buttonNamed(logs().first(), /Compare with/).click()
    await logs().first().getByText("Both requests were cancelled.").waitFor()
    expect(await exactText(logs().first(), "Response").count()).toBe(0)
  })

  it("keeps help for a long custom key on screen and returns focus after Escape", async () => {
    await page.setViewportSize({ width: 360, height: 520 })
    await button("Add field").click()
    const name = input("Field name").last()
    await name.fill("test".repeat(200))
    await name.press("Tab")
    const trigger = buttonNamed(page, /^test.*Help$/)
    expect(
      await trigger.evaluate((element) => document.activeElement === element),
    ).toBe(true)
    await page.keyboard.press("Enter")
    const help = page.getByRole("dialog")
    await help.waitFor()
    const bounds = await help.boundingBox()
    expect(bounds?.y).toBeGreaterThanOrEqual(0)
    expect(bounds && bounds.y + bounds.height).toBeLessThanOrEqual(520)
    await capture(page, "long-help")
    await page.keyboard.press("Escape")
    await help.waitFor({ state: "hidden" })
    expect(
      await trigger.evaluate((element) => document.activeElement === element),
    ).toBe(true)
  })

  it("shows the raw reply without interpreting credential types or issuing extra reads", async () => {
    await pair()
    await page.setViewportSize({ width: 1440, height: 900 })
    const sites = ["example.test"]
    const account = { USR: "demo", PWD: null, sites }
    const list = {
      STATUS: 0,
      Entries: [
        { USR: "listed", PWD: "Not Included", sites },
        account,
        { USR: "empty", PWD: "", sites },
        { USR: "missing", sites },
      ],
    }
    const read = {
      STATUS: 0,
      Entry_0: account,
      Entries: [account],
      RequiresUserAuthenticationToFill: true,
    }
    vi.spyOn(helper, "answerQuery").mockImplementation(async (cmd, query) => {
      helper.queries.push(cmd)
      if (query.URL === "example.test") {
        if (cmd === Cmd.GetLoginNamesForUrl) return list
        if (cmd === Cmd.GetPasswordForLoginName && query.USR === account.USR)
          return read
      }
      return { STATUS: 3 }
    })

    async function checkResponse(expected: object, shot: string) {
      const latest = logs().first()
      const raw = latest.locator('code[data-direction="response"]')
      expect(JSON.parse((await raw.textContent()) ?? "null")).toEqual(expected)
      expect(await byRole(latest, "region", "PWD").count()).toBe(0)
      expect(await latest.textContent()).not.toMatch(/passkey/i)
      await capture(page, shot)
    }

    await button("Send").click()
    await checkResponse(list, "pwd-list")
    expect(helper.queries).toEqual([Cmd.GetLoginNamesForUrl])

    await selectMethod(page, "CmdGetPassword4LoginName")
    await input("Value").last().fill(account.USR)
    await button("Send").click()
    await expectCount(logs(), 2)
    await checkResponse(read, "pwd-read")
    expect(helper.queries).toEqual([
      Cmd.GetLoginNamesForUrl,
      Cmd.GetPasswordForLoginName,
    ])
  })

  it("keeps every mock entry for a shared IP, with long text and distinct ports", async () => {
    await pair()
    const site = "192.0.2.30"
    helper.logins = Array.from({ length: 40 }, (_, index) => ({
      site,
      username: index === 39 ? `长文本<&>${"x".repeat(350)}` : "same-name",
      alsoFor: [`${site}:${8000 + index}`],
      password: "fixture-only",
    }))
    await setUrlMode(page, "Enter manually")
    await input("Top-level url").fill("outer.example.test")
    await input("Value").nth(1).fill(site)
    await button("Send").click()
    const result = logs().first().locator('code[data-direction="response"]')
    await result.waitFor()
    const expected = helper.logins.map(({ username, alsoFor }) => ({
      USR: username,
      PWD: "Not Included",
      sites: [site, ...(alsoFor ?? [])],
    }))
    expect(JSON.parse((await result.textContent()) ?? "null")).toEqual({
      STATUS: 0,
      Entries: expected,
    })
    for (const width of [1440, 1216, 1024, 390]) {
      await page.setViewportSize({ width, height: 760 })
      await result.getByText(/长文本/).scrollIntoViewIfNeeded()
      await capture(page, `long-reply-${width}`)
    }
    await page.setViewportSize({ width: 1280, height: 800 })
    await input("Value").nth(1).fill("missing.example.test")
    await button("Send").click()
    await logs()
      .first()
      .getByText(/No matches/)
      .waitFor()
    expect(await logs().count()).toBe(2)
    expect(
      await logs()
        .nth(1)
        .getByRole("button")
        .first()
        .getAttribute("aria-expanded"),
    ).toBe("false")
    await logs().nth(1).getByRole("button").first().click()
    expect(
      await logs()
        .nth(1)
        .locator('code[data-direction="response"]')
        .textContent(),
    ).toContain("长文本")
    await button("Clear").click()
    await byRole(page, "region", "Request preview").waitFor()
    expect(await logs().count()).toBe(0)
    expect(await byRole(page, "region", "Request preview").count()).toBe(1)
  })

  it("drops paired data and drafts when another window locks Passwords, then allows a fresh pairing", async () => {
    await pair()
    helper.logins = [
      {
        site: "example.test",
        username: "previous-session",
        password: "fixture-only",
      },
    ]
    await button("Send").click()
    await logs()
      .first()
      .getByText(/previous-session/)
      .waitFor()
    await setUrlMode(page, "Enter manually")
    await input("Top-level url").fill("edited.example.test")
    await selectMethod(page, "CmdSetIconNTitle")
    await input("Value").fill("other-draft")
    await selectMethod(page, "CmdGetLoginNames4URL")
    await extension.lockFromElsewhere()
    await page.bringToFront()
    await button("Start pairing").waitFor()
    expect(await button("Send").isDisabled()).toBe(true)
    expect(await page.locator("main").textContent()).not.toContain(
      "previous-session",
    )
    await button("Advanced").click()
    expect(await input("Top-level url").inputValue()).toBe("example.test")
    await selectMethod(page, "CmdSetIconNTitle")
    expect(await input("Value").inputValue()).not.toBe("other-draft")
    await pair()
    expect(await logs().count()).toBe(0)
    expect(await byRole(page, "region", "Request preview").count()).toBe(1)
  })

  it("never restores a pending exchange after locking from a second tab", async () => {
    await pair()
    const other = await extension.openExtensionPage("options.html#debug")
    await page.bringToFront()
    await selectMethod(page, "CmdGetPassword4LoginName")
    const release = helper.holdReads()
    try {
      await input("Value").last().fill("before-lock")
      await button("Send").click()
      await expect.poll(() => helper.queries.length).toBe(1)
      await other.bringToFront()
      await buttonNamed(other, "Lock").click()
      await buttonNamed(other, "Start pairing").waitFor({ timeout: 4000 })
      await byRole(page, "region", "Request preview").waitFor()
      await page.bringToFront()
      await button("Start pairing").waitFor()
      expect(await button("Cancel request").count()).toBe(0)
      expect(await input("Value").count()).toBe(2)
    } finally {
      release()
    }
    await pair()
    await button("Send").click()
    await logs()
      .first()
      .getByText(/No matches/)
      .waitFor()
    expect(await logs().count()).toBe(1)
    expect(await page.locator("main").textContent()).not.toContain(
      "before-lock",
    )
  })

  it("keeps a running request immutable across edits, switches and repeated shortcuts", async () => {
    await pair()
    await selectMethod(page, "CmdGetPassword4LoginName")
    const release = helper.holdReads()
    try {
      await input("Value").last().fill("initial")
      await button("Send").click()
      await button("Cancel request").waitFor()
      expect(await button("Clear").isDisabled()).toBe(true)
      expect(await button("Copy request and result").isDisabled()).toBe(true)
      await input("Value").last().fill("edited")
      await input("Value").last().press("Control+Enter")
      await selectMethod(page, "CmdSetIconNTitle")
      await input("Value").press("Meta+Enter")
      await button("Cancel request").click()
      await exactText(logs().first(), "Cancelled").waitFor()
      expect(helper.queries).toEqual([Cmd.GetPasswordForLoginName])
      expect(await logs().first().locator("code").count()).toBe(1)
      expect(await logs().first().textContent()).toContain("initial")
      expect(await logs().first().textContent()).not.toContain("edited")
      await selectMethod(page, "CmdGetPassword4LoginName")
      expect(await input("Value").last().inputValue()).toBe("edited")
      await button("Send").click()
      await expect.poll(() => helper.queries.length).toBe(2)
    } finally {
      release()
    }
    await logs()
      .first()
      .getByText(/No matches/)
      .waitFor()
    expect(await logs().count()).toBe(2)
    expect(await logs().first().textContent()).toContain("edited")
    expect(await logs().last().textContent()).toContain("Cancelled")
  })

  it("round-trips multiline strings without losing focus and removes the last row by keyboard", async () => {
    await selectMethod(page, "CmdSetIconNTitle")
    await button("JSON").click()
    const json = input("Message fields")
    await json.fill(
      JSON.stringify({
        title: "line one\nline two",
        flag: true,
        none: null,
        n: -1.25,
      }),
    )
    await button("Form").click()
    const values = input("Value")
    expect(await values.nth(2).inputValue()).toBe("null")
    await values.first().fill("edited")
    expect(
      await values
        .first()
        .evaluate((element) => document.activeElement === element),
    ).toBe(true)
    await page.keyboard.type(" line")
    await page.keyboard.press("Enter")
    await page.keyboard.type("next")
    await button("JSON").click()
    expect(JSON.parse(await json.inputValue())).toEqual({
      title: "edited line\nnext",
      flag: true,
      none: null,
      n: -1.25,
    })
    await button("Form").click()
    for (let remaining = 3; remaining >= 0; remaining--) {
      await button("Remove field").last().press("Enter")
      await expect.poll(() => input("Field name").count()).toBe(remaining)
      const target =
        remaining === 0 ? button("Add field") : input("Field name").last()
      await expectFocus(target)
    }
    await button("JSON").click()
    expect(await json.inputValue()).toBe("{}")
  })

  it("rejects reserved plain fields and retains only the 20 newest exchanges", async () => {
    await selectMethod(page, "CmdSetIconNTitle")
    await button("JSON").click()
    const json = input("Message fields")
    for (const key of ["cmd", "frameId", "tabId"]) {
      await json.fill(JSON.stringify({ [key]: 1 }))
      await button("Send").click()
      await page.getByText(/Set cmd in the command field/).waitFor()
      expect(await logs().count()).toBe(0)
    }
    for (let index = 0; index < 22; index++) {
      await json.fill(JSON.stringify({ sequence: index }))
      await json.press("Control+Enter")
      const reply = logs().first().locator('code[data-direction="response"]')
      await expect
        .poll(
          async () =>
            JSON.parse((await reply.textContent()) ?? "null").sequence,
        )
        .toBe(index)
    }
    expect(await logs().count()).toBe(20)
    await logs().last().getByRole("button").first().click()
    const oldest = logs().last()
    expect(
      JSON.parse(
        (await oldest
          .locator('code[data-direction="request"]')
          .textContent()) ?? "null",
      ),
    ).toMatchObject({ cmd: 3, sequence: 2 })
    expect(
      JSON.parse(
        (await oldest
          .locator('code[data-direction="response"]')
          .textContent()) ?? "null",
      ),
    ).toMatchObject({ sequence: 2 })
    await page.reload()
    await byRole(page, "region", "Request preview").waitFor()
    expect(helper.pairingMessages).toBe(0)
  })
})
