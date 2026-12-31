import type { Settings } from "@/lib/settings"

export type Language = "zh-CN" | "en"

/** Projects one ordered pair table into stable English and Chinese dictionaries. */
export function byLanguage<Labels extends Record<string, unknown>>(
  labels: { [K in keyof Labels]: readonly [Labels[K], NoInfer<Labels[K]>] },
): Record<Language, Labels> {
  const project = (index: 0 | 1) => {
    const result = {} as Labels
    for (const key in labels) result[key] = labels[key][index]
    return result
  }
  return { en: project(0), "zh-CN": project(1) }
}

function browserLanguage(): string {
  try {
    return browser.i18n.getUILanguage()
  } catch {
    // Test doubles of the extension API leave i18n out.
    return navigator.language
  }
}

/** The language a setting stands for; "system" follows the browser's interface language. */
export function resolveLanguage(setting: Settings["language"]): Language {
  if (setting !== "system") return setting
  return browserLanguage().toLowerCase().startsWith("zh") ? "zh-CN" : "en"
}
