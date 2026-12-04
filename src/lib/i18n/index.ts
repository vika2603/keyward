import { type Language, resolveLanguage } from "./language"
import * as common from "./messages/common"
import * as options from "./messages/options"
import * as overlays from "./messages/overlays"
import * as popup from "./messages/popup"

const catalogs = {
  en: { ...common.en, ...popup.en, ...overlays.en, ...options.en },
  "zh-CN": {
    ...common.zhCN,
    ...popup.zhCN,
    ...overlays.zhCN,
    ...options.zhCN,
  },
}

export { type Language, resolveLanguage }

export type MessageKey = keyof typeof catalogs.en

let current: Language = resolveLanguage("system")

export function currentLanguage(): Language {
  return current
}

export function setLanguage(language: Language): void {
  current = language
}

/** Han characters, CJK punctuation and kana, and full-width forms. */
const WIDE_CHARACTER = /[\p{Script=Han}\u3000-\u30ff\uff00-\uffef]/u

function isWide(character: string | undefined): boolean {
  return character !== undefined && WIDE_CHARACTER.test(character)
}

/**
 * Fills a zh-CN template. The templates separate a placeholder from Chinese text with an ASCII
 * space, as Chinese text sets one before Latin letters and digits. A space that the value would
 * leave between two wide characters is dropped, while separators such as " · " stay.
 */
function fillChinese(
  text: string,
  params: Record<string, string | number>,
): string {
  return text.replace(
    /( ?)\{(\w+)\}( ?)/g,
    (
      match,
      leadingSpace: string,
      name: string,
      trailingSpace: string,
      offset: number,
    ) => {
      if (!(name in params)) return match
      const value = String(params[name])
      const joinsBefore =
        isWide(text[offset - 1]) && isWide(value.at(0)) && leadingSpace !== ""
      const joinsAfter =
        isWide(value.at(-1)) &&
        isWide(text[offset + match.length]) &&
        trailingSpace !== ""
      const before = joinsBefore ? "" : leadingSpace
      const after = joinsAfter ? "" : trailingSpace
      return `${before}${value}${after}`
    },
  )
}

/** The text for a key in the current language, with `{name}` placeholders filled from `params`. */
export function t(
  key: MessageKey,
  params?: Record<string, string | number>,
): string {
  const text: string = catalogs[current][key]
  if (!params) return text
  if (current === "zh-CN") return fillChinese(text, params)
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  )
}

/** Sentences read as one text: spaced apart in English and run together in Chinese. */
export function joinSentences(sentences: readonly string[]): string {
  return sentences.filter(Boolean).join(current === "zh-CN" ? "" : " ")
}
