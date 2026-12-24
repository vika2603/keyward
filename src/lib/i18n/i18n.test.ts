import { afterEach, describe, expect, it } from "vitest"
import { joinSentences, resolveLanguage, setLanguage, t } from "."
import * as common from "./messages/common"
import * as options from "./messages/options"
import * as overlays from "./messages/overlays"
import * as popup from "./messages/popup"

const placeholders = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

afterEach(() => setLanguage("en"))

describe("catalogs", () => {
  it("give every key text in both languages, with the same placeholders", () => {
    for (const catalog of [common, popup, overlays, options]) {
      for (const [key, english] of Object.entries(catalog.en)) {
        const chinese = (catalog.zhCN as Record<string, string>)[key]
        expect(english, key).toBeTruthy()
        expect(chinese, key).toBeTruthy()
        expect(placeholders(chinese as string), key).toEqual(
          placeholders(english),
        )
      }
    }
  })
})

describe("t", () => {
  it("fills placeholders in the current language", () => {
    setLanguage("zh-CN")
    expect(t("popup.main.noLogins", { host: "github.com" })).toBe(
      "没有 github.com 的登录。",
    )
    setLanguage("en")
    expect(t("popup.main.noLogins", { host: "github.com" })).toBe(
      "No logins for github.com.",
    )
  })

  it("sets a Chinese value into zh-CN text without spaces and keeps them around Latin text", () => {
    setLanguage("zh-CN")
    expect(t("popup.transfer.copied", { vault: "工作" })).toBe("已复制到工作。")
    expect(t("popup.transfer.copied", { vault: "GitHub" })).toBe(
      "已复制到 GitHub。",
    )
    expect(t("popup.trash.restored", { name: "工作" })).toBe("已恢复工作。")
    expect(t("popup.trash.restored", { name: "GitHub" })).toBe(
      "已恢复 GitHub。",
    )
    expect(t("popup.detail.deletedNotice", { name: "工作 GitHub" })).toBe(
      "已将工作 GitHub 移到回收站。",
    )
  })

  it("joins full-width punctuation in zh-CN without a space and leaves separators alone", () => {
    setLanguage("zh-CN")
    expect(t("popup.detail.deletedNotice", { name: "《工作》" })).toBe(
      "已将《工作》移到回收站。",
    )
    expect(t("popup.main.noResults", { query: "GitHub" })).toBe(
      "没有与「GitHub」匹配的条目。",
    )
    expect(
      t("options.sites.lookup.fromRule", { rule: "工作", site: "github.com" }),
    ).toBe("工作\u00a0· github.com")
  })

  it("leaves English spacing as the template has it", () => {
    setLanguage("en")
    expect(t("popup.transfer.copied", { vault: "工作" })).toBe(
      "Copied to 工作.",
    )
  })
})

describe("joinSentences", () => {
  it("spaces English sentences and runs Chinese ones together, skipping empty ones", () => {
    expect(
      joinSentences(["Found 2 items.", "", "Work couldn't be searched."]),
    ).toBe("Found 2 items. Work couldn't be searched.")
    setLanguage("zh-CN")
    expect(joinSentences(["找到 2 个条目。", "无法搜索工作。"])).toBe(
      "找到 2 个条目。无法搜索工作。",
    )
  })
})

describe("resolveLanguage", () => {
  it("keeps an explicit choice", () => {
    expect(resolveLanguage("zh-CN")).toBe("zh-CN")
    expect(resolveLanguage("en")).toBe("en")
  })
})
