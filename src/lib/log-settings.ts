import { storage } from "wxt/utils/storage"
import { isRecord } from "./guards"

import {
  DEFAULT_LOG_MB,
  isLogCapacity,
  LOG_LEVELS,
  type LogLevel,
} from "./setting-values"

export {
  DEFAULT_LOG_MB,
  isLogCapacity,
  LOG_CAPACITIES,
  LOG_LEVELS,
  type LogLevel,
} from "./setting-values"

export const LOG_DURATIONS = ["15m", "1h", "session", "manual"] as const
export type LogPreferences = {
  level: LogLevel
  limitMb: number
  stop: (typeof LOG_DURATIONS)[number]
}
export type LogSettings = LogPreferences & {
  enabled: boolean
  recording: boolean
  until?: number
}

export type LogSettingsApi = {
  "options.logging": {
    payload: Partial<LogPreferences & { enabled: boolean }>
    result: LogSettings
  }
}

// Enabling a recording is separate from importing or resetting ordinary settings.
export const logSession = storage.defineItem<LogSettings>(
  "session:logging.state",
)

export function logPreferences(value: unknown): LogPreferences {
  const source = isRecord(value) ? value : {}
  return {
    level: LOG_LEVELS.find((level) => level === source.level) ?? "INFO",
    limitMb: isLogCapacity(source.limitMb) ? source.limitMb : DEFAULT_LOG_MB,
    stop: LOG_DURATIONS.find((stop) => stop === source.stop) ?? "session",
  }
}

export function recordingDeadline(stop: LogPreferences["stop"]) {
  if (stop === "15m" || stop === "1h")
    return Date.now() + (stop === "15m" ? 15 : 60) * 60_000
  return undefined
}
