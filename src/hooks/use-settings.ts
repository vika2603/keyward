import { useEffect, useState } from "react"
import { notifyError } from "@/components/keyward/notify"
import {
  getSettings,
  type Settings,
  type SettingsChange,
  settingsItem,
  updateSettings,
} from "@/lib/settings"

/** The current settings, kept in sync with storage, and a function that changes some of them. */
export function useSettings(): [
  Settings | null,
  (patch: SettingsChange) => Promise<unknown>,
] {
  const [settings, setSettings] = useState<Settings | null>(null)
  useEffect(() => {
    let generation = 0
    const refresh = () => {
      const request = ++generation
      void getSettings().then((next) => {
        if (request === generation) setSettings(next)
      }, notifyError)
    }
    const stop = settingsItem.watch(refresh)
    refresh()
    return () => {
      generation++
      stop()
    }
  }, [])
  return [settings, (patch) => updateSettings(patch).catch(notifyError)]
}
