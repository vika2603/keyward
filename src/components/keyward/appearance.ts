import { useLayoutEffect, useState } from "react"
import { type Language, resolveLanguage, setLanguage } from "@/lib/i18n"
import {
  generalSettingsFrom,
  type Settings,
  settingsItem,
} from "@/lib/settings"
import { isDarkTheme } from "@/lib/theme"

interface Appearance {
  language: Language | null
  density: Settings["density"]
  theme: Settings["theme"]
}

/** The only preference kept synchronously for the first paint of a new extension page. */
export const THEME_HINT_KEY = "keyward.theme"

function rememberTheme(theme: Settings["theme"]): void {
  try {
    localStorage.setItem(THEME_HINT_KEY, theme)
  } catch {
    // Storage can be unavailable in a restricted extension context.
  }
}

/** Resolve all display preferences together, without parsing site rules on every frame open. */
export function useAppearance(): Appearance {
  const [appearance, setAppearance] = useState<Appearance>({
    language: null,
    theme: "system",
    density: "standard",
  })

  useLayoutEffect(() => {
    let pending = true
    const apply = (value: unknown) => {
      const settings = generalSettingsFrom(value)
      const language = resolveLanguage(settings.language)
      setLanguage(language)
      document.documentElement.lang = language
      const { theme, density } = settings
      if (window === window.top) rememberTheme(theme)
      setAppearance((prev) =>
        prev.theme === theme &&
        prev.density === density &&
        prev.language === language
          ? prev
          : { theme, density, language },
      )
    }
    const stop = settingsItem.watch((next) => {
      pending = false
      apply(next)
    })
    // A newer change or an unmount takes precedence over the initial read.
    void settingsItem.getValue().then(
      (value) => {
        if (pending) apply(value)
      },
      () => {
        if (pending) apply(null)
      },
    )
    return () => {
      pending = false
      stop()
    }
  }, [])

  useLayoutEffect(() => {
    // Leave the pre-paint theme intact until storage has answered.
    if (!appearance.language && document.documentElement.style.colorScheme)
      return
    const media = matchMedia("(prefers-color-scheme: dark)")
    const apply = () => {
      const dark = isDarkTheme(appearance.theme)
      document.documentElement.classList.toggle("dark", dark)
      // Native controls and scrollbars follow, and an overlay frame's scheme must equal the one its
      // iframe element declares, or Chrome paints an opaque backdrop behind the frame.
      document.documentElement.style.colorScheme = dark ? "dark" : "light"
    }
    apply()
    media.addEventListener("change", apply)
    return () => media.removeEventListener("change", apply)
  }, [appearance.theme, appearance.language])

  return appearance
}
