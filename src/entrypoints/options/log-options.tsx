import { ChevronRightIcon } from "lucide-react"
import { createContext, useContext, useRef } from "react"
import { callBackground } from "@/background/api"
import { ChoiceSelect } from "@/components/keyward/choice-select"
import { notifyError } from "@/components/keyward/notify"
import { useSavedValue } from "@/hooks/use-saved-value"
import { LOG_LEVELS } from "@/lib/activity-log"
import { LOG_CAPACITIES } from "@/lib/diagnostics"
import { currentLanguage } from "@/lib/i18n"
import {
  type LogSettings,
  type LogSettingsApi,
  logSession,
} from "@/lib/log-settings"
import { Option, OptionGroup, SwitchOption } from "./parts"

// Only the log viewer subscribes to entries. All other pages watch a small settings item.
const source = {
  getValue: () => callBackground("options.logging", {}),
  watch: (update: (value: LogSettings) => void) =>
    logSession.watch((value) => {
      if (value) update(value)
      else void source.getValue().then(update, notifyError)
    }),
}

export function useLogSettings() {
  return useSavedValue(source)
}
export const LoggingContext = createContext<LogSettings | null>(null)

function change(payload: LogSettingsApi["options.logging"]["payload"]) {
  void callBackground("options.logging", payload).catch(notifyError)
}

const levelNames = LOG_LEVELS.toReversed().map(
  (level) => [level, level] as const,
)

function levelLabel() {
  return currentLanguage() === "zh-CN" ? "日志级别" : "Log level"
}

export function LogLevelSelect({ className }: { className: string }) {
  const settings = useContext(LoggingContext)
  if (!settings?.enabled) return null
  return (
    <ChoiceSelect
      className={className}
      label={levelLabel()}
      value={settings.level}
      names={levelNames}
      onChange={(level) => change({ level })}
    />
  )
}

export function LogOptions() {
  const settings = useContext(LoggingContext)
  const reveal = useRef(false)
  if (!settings) return null
  const zh = currentLanguage() === "zh-CN"
  const limitLabel = zh ? "容量上限" : "Size limit"
  const stopLabel = zh ? "自动停止" : "Auto-stop"
  const recording = zh ? "记录中" : "Recording"
  const stopped = zh ? "已停止" : "Stopped"
  return (
    <OptionGroup title={zh ? "诊断日志" : "Diagnostic logging"}>
      <SwitchOption
        name={zh ? "启用日志" : "Enable logging"}
        checked={settings.enabled}
        onCheckedChange={(enabled) => {
          reveal.current = enabled
          change({ enabled })
        }}
      />
      {settings.enabled && (
        <>
          <Option name={levelLabel()}>
            <LogLevelSelect className="min-w-32" />
          </Option>
          <Option name={limitLabel}>
            <ChoiceSelect
              className="min-w-32"
              label={limitLabel}
              value={settings.limitMb}
              names={LOG_CAPACITIES.map((size) => [size, `${size} MiB`])}
              onChange={(limitMb) => change({ limitMb })}
            />
          </Option>
          <Option name={stopLabel}>
            <ChoiceSelect
              className="min-w-32"
              label={stopLabel}
              value={settings.stop}
              names={[
                ["15m", zh ? "15 分钟后" : "After 15 minutes"],
                ["1h", zh ? "1 小时后" : "After 1 hour"],
                ["session", zh ? "关闭浏览器时" : "On browser exit"],
                ["manual", zh ? "手动停止" : "Manually"],
              ]}
              onChange={(stop) => change({ stop })}
            />
          </Option>
          <a
            href="#diagnostics"
            ref={(link) => {
              if (link && reveal.current) {
                reveal.current = false
                link.scrollIntoView({ block: "nearest" })
              }
            }}
            className="flex items-center gap-2 py-4 text-sm font-medium text-brand-ink hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            {zh ? "查看日志" : "View logs"}
            <span className="ml-auto flex items-center gap-2 text-[13px] font-normal text-muted-foreground">
              <span
                className={
                  settings.recording
                    ? "size-2 rounded-full bg-emerald-600 dark:bg-emerald-400"
                    : "size-2 rounded-full bg-muted-foreground"
                }
              />
              {settings.recording ? recording : stopped}
              <ChevronRightIcon className="size-4" />
            </span>
          </a>
        </>
      )}
    </OptionGroup>
  )
}
