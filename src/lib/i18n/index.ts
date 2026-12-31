import { type Language, resolveLanguage } from "./language"
import { common } from "./messages/common"
import { options } from "./messages/options"
import { overlays } from "./messages/overlays"
import { popup } from "./messages/popup"

const messages = { ...common, ...popup, ...overlays, ...options }
const languageIndex = { en: 0, "zh-CN": 1 } as const satisfies Record<
  Language,
  number
>

export { type Language, resolveLanguage }

export type MessageKey = keyof typeof messages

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
  const text: string = messages[key][languageIndex[current]]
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

/** Page-local labels stay in their own bundle. Select a stable dictionary on each language change. */
export function localizedLabels<Labels extends Record<string, unknown>>(
  labels: { [K in keyof Labels]: readonly [Labels[K], NoInfer<Labels[K]>] },
) {
  const project = (index: 0 | 1) => {
    const result = {} as Labels
    for (const key in labels) result[key] = labels[key][index]
    return result
  }
  const byLanguage = { en: project(0), "zh-CN": project(1) }
  return () => byLanguage[current]
}
