import { storage } from "wxt/utils/storage"
import {
  type ActivitySnapshot,
  type ActivityUpdate,
  type Diagnostics,
  type LogEntry,
  type LookupTrace,
  requestActivity,
  summarizeReply,
} from "@/lib/diagnostics"
import { isRecord } from "@/lib/guards"
import {
  isLogCapacity,
  type LogSettings,
  type LogSettingsApi,
  logPreferences,
  logSession,
  recordingDeadline,
} from "@/lib/log-settings"
import type { Handlers, RequestMiddleware } from "@/lib/messaging"
import { serialQueue } from "@/lib/serial-queue"
import { instrument, type MethodTrace } from "@/lib/trace-method"
import { ActivityStore } from "./activity-store"

const PREFERENCES = "local:logging.preferences"
const STOP_ALARM = "logging.stop"
type LogChange = Partial<
  Record<keyof LogSettingsApi["options.logging"]["payload"], unknown>
> & {
  recording?: boolean
  expire?: boolean
}

type RuntimeArgs = [...Parameters<RequestMiddleware>, LookupTrace?]

function runtimeRequest(
  ...[request, next]: RuntimeArgs
): MethodTrace<RuntimeArgs, unknown> {
  const { type, sender, fields } = request
  return {
    activity: requestActivity(
      type,
      sender.kind,
      fields,
      sender.url,
      sender.frameId,
    ),
    withTrace: (trace) => [request, next, trace],
    summarize: (value) => {
      const summary = summarizeReply(type, value, fields)
      if (
        type === "content.closeMenu" &&
        typeof sender.menuDismissed === "boolean"
      )
        summary.result = { ...summary.result, dismissed: sender.menuDismissed }
      return summary
    },
  }
}

/** A single worker owns the recording. Options pages may leave and return while reproducing a bug. */
export class ActivityMonitor {
  private readonly pages = new Set<Browser.runtime.Port>()
  private readonly write = serialQueue()
  private readonly configure = serialQueue()
  private readonly store = new ActivityStore()
  private sent = new WeakSet<LogEntry>()
  private memoryOnly = false
  private preferencesError = false
  private settings: LogSettings = {
    ...logPreferences(null),
    enabled: false,
    recording: false,
  }
  private loaded = false
  private initialized = false
  private readonly ready: Promise<void>
  private timer?: ReturnType<typeof setTimeout>

  constructor(private readonly journal: Diagnostics) {
    this.ready = this.restore()
      .catch(() => {
        this.preferencesError = true
      })
      .finally(() => {
        this.initialized = true
      })
    browser.alarms.onAlarm.addListener(({ name }) => {
      if (name === STOP_ALARM)
        void this.change({ expire: true }).catch(() => {})
    })
    journal.subscribe(() => {
      if (this.loaded && !this.timer) this.schedulePublish()
    })
  }

  // Once initialized, disabled logging adds no asynchronous step before a handler.
  readonly middleware: RequestMiddleware = (request, next) => {
    if (request.type === "options.logging") return next()
    // A cold worker must open the side panel before the click's user activation expires.
    if (!this.initialized && request.type !== "content.setSidePanel")
      return this.ready.then(() => this.middleware(request, next))
    return this.journal.enabled ? this.record(request, next) : next()
  }

  @instrument(runtimeRequest, (monitor: ActivityMonitor) => monitor.journal)
  private async record(...[{ sender }, next, trace]: RuntimeArgs) {
    if (trace) sender.activityId = trace.id
    return next()
  }

  private async restore() {
    const session = await logSession.getValue()
    const saved = session ?? (await storage.getItem(PREFERENCES))
    const prefs = logPreferences(saved)
    // Only an explicit "manual" opt-in can carry over to another browser session.
    const enabled =
      isRecord(saved) &&
      saved.enabled === true &&
      (!!session || prefs.stop === "manual")
    const until = session?.until
    const timed = prefs.stop === "15m" || prefs.stop === "1h"
    const recording =
      enabled &&
      saved.recording === true &&
      (!timed || (typeof until === "number" && until > Date.now()))
    this.settings = {
      ...prefs,
      enabled,
      recording,
      until: recording ? until : undefined,
    }
    if (session?.recording && !recording)
      await logSession.setValue(this.settings)
    if (enabled) {
      await this.load()
      if (this.settings.until) await this.schedule()
    }
    this.apply()
  }

  private async load() {
    if (this.loaded) return
    this.loaded = true
    const previous = await this.store.load().catch(() => {
      this.memoryOnly = true
      return null
    })
    if (previous) {
      const { recording, level, until, limitMb } = this.settings
      this.journal.configure(level, until)
      this.journal.setLimit(limitMb)
      this.journal.restore({ ...previous, recording })
    }
  }

  private apply() {
    const { level, limitMb, recording, until } = this.settings
    this.journal.configure(level, until)
    this.journal.setLimit(limitMb)
    this.journal.setRecording(recording)
  }

  private async schedule() {
    const { until } = this.settings
    if (until !== undefined)
      await browser.alarms.create(STOP_ALARM, { when: until })
    else await browser.alarms.clear(STOP_ALARM)
  }

  readonly handlers = {
    "options.logging": {
      allow: ["options"],
      handle: async (fields) => {
        if (Object.keys(fields).length) {
          const { enabled, level, limitMb, stop } = fields
          await this.change({ enabled, level, limitMb, stop })
        } else await this.ready
        return this.settings
      },
    },
  } satisfies Handlers<LogSettingsApi>

  private change(action: LogChange) {
    return this.configure(async () => {
      await this.ready
      const before = this.settings
      if (action.expire && (!before.until || Date.now() < before.until)) return
      if (!before.enabled && action.enabled !== true) return
      const enabled =
        typeof action.enabled === "boolean" ? action.enabled : before.enabled
      const prefs = logPreferences({
        level: action.level ?? before.level,
        limitMb: action.limitMb ?? before.limitMb,
        stop: action.stop ?? before.stop,
      })
      const recording =
        enabled &&
        !action.expire &&
        (action.recording ?? (!before.enabled || before.recording))
      let until = before.until
      if (!recording) until = undefined
      else if (!before.recording || prefs.stop !== before.stop)
        until = recordingDeadline(prefs.stop)
      const next = { ...prefs, enabled, recording, until }
      if (!recording) this.journal.setRecording(false)
      if (enabled) await this.load()
      try {
        await storage.setItem(PREFERENCES, {
          ...prefs,
          enabled: enabled && prefs.stop === "manual",
          recording: recording && prefs.stop === "manual",
        })
        await logSession.setValue(next)
        this.preferencesError = false
      } catch (error) {
        this.preferencesError = true
        this.publish()
        throw error
      }
      this.settings = next
      this.apply()
      if (until !== before.until) await this.schedule()
      if (!enabled) {
        for (const port of this.pages) port.disconnect()
        this.pages.clear()
      }
      this.publish()
    })
  }

  private send(port: Browser.runtime.Port, snapshot: ActivityUpdate) {
    try {
      port.postMessage(snapshot)
    } catch {
      this.pages.delete(port)
    }
  }

  // Keep one timer outstanding until the writer is free. A slow save then
  // batches subsequent changes without queuing full copies of the journal.
  private schedulePublish() {
    const timer = setTimeout(
      () => {
        void this.write(async () => {
          if (this.timer !== timer) return
          this.timer = undefined
          await this.flush(this.journal.snapshot)
        })
      },
      this.pages.size ? 120 : 1000,
    )
    this.timer = timer
  }

  // Explicit actions (especially clear) must publish their own snapshot even
  // if more activity arrives while a previous write is in flight.
  private publish() {
    clearTimeout(this.timer)
    this.timer = undefined
    const snapshot = this.journal.snapshot
    void this.write(() => this.flush(snapshot))
  }

  private async flush(snapshot: ActivitySnapshot) {
    try {
      await this.store.save(snapshot)
      this.memoryOnly = false
    } catch {
      this.memoryOnly = true
    }
    if (!this.pages.size) return
    // Each revision is a new object. Weak references let evicted rows go
    // without rebuilding a full ID map for every batch.
    const { entries } = snapshot
    const changes = entries.filter((entry) => !this.sent.has(entry))
    for (const entry of changes) this.sent.add(entry)
    const update: ActivityUpdate = {
      ...snapshot,
      memoryOnly: this.memoryOnly,
      preferencesError: this.preferencesError,
      oldestId: entries.at(-1)?.id,
      entries: changes,
    }
    for (const port of this.pages) this.send(port, update)
  }

  readonly connect = (port: Browser.runtime.Port) => {
    let connected = true
    void this.ready.then(() =>
      this.write(async () => {
        if (!connected) return
        if (!this.settings.enabled) {
          port.disconnect()
          return
        }
        const snapshot = this.journal.snapshot
        this.pages.add(port)
        if (this.pages.size === 1) {
          this.sent = new WeakSet(snapshot.entries)
          if (this.timer) {
            clearTimeout(this.timer)
            this.schedulePublish()
          }
        }
        this.send(port, {
          ...snapshot,
          memoryOnly: this.memoryOnly,
          preferencesError: this.preferencesError,
        })
      }),
    )
    const receive = (action: unknown) => {
      const limitMb = isRecord(action) ? action.limitMb : undefined
      if (
        action !== "start" &&
        action !== "stop" &&
        action !== "clear" &&
        !isLogCapacity(limitMb)
      )
        return
      void this.ready.then(() => {
        if (!connected || !this.settings.enabled) return
        if (action === "clear") {
          this.journal.clear()
          this.publish()
          return
        }
        void this.change(
          isLogCapacity(limitMb)
            ? { limitMb }
            : { recording: action === "start" },
        ).catch(() => {})
      })
    }
    port.onMessage.addListener(receive)
    return () => {
      connected = false
      this.pages.delete(port)
      port.onMessage.removeListener(receive)
    }
  }
}
