import {
  ArrowDownToLineIcon,
  ArrowLeftIcon,
  ArrowUpToLineIcon,
  CircleIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  LayersIcon,
  type LucideIcon,
  PauseIcon,
  PlayIcon,
  ScrollTextIcon,
  SquareIcon,
  Trash2Icon,
} from "lucide-react"
import { useEffect, useState } from "react"
import { notify, notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import { currentLanguage } from "@/lib/i18n"
import { FieldHelp } from "../field-help"
import { LogLevelSelect } from "../log-options"
import { activityTitle } from "../navigation"
import { PageHeader } from "../parts"
import { downloadActivity } from "./activity-download"
import { ActivityFilters } from "./activity-filter"
import { activityLabels } from "./activity-labels"
import { ActivityRange } from "./activity-pager"
import { ActivityPreview } from "./activity-preview"
import { activityReport, activityText, prepareReport } from "./activity-report"
import { ActivityRow } from "./activity-row"
import { ActivitySettings } from "./activity-settings"
import { foldRepeats } from "./activity-summary"
import { ActivityTimings } from "./activity-timings"
import { useActivity } from "./use-activity"
import { type ActivityView, useActivityView } from "./use-activity-view"

function LogAction({
  icon: Icon,
  label,
  disabled,
  onClick,
}: {
  icon: LucideIcon
  label: string
  disabled: boolean
  onClick: () => void
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="px-2 @max-[64rem]/log:size-7 @max-[64rem]/log:p-0 @max-[25rem]/log:size-6"
      disabled={disabled}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <Icon />
      <span className="@max-[64rem]/log:hidden">{label}</span>
    </Button>
  )
}

function ScrollControls({
  view,
  recording,
}: {
  view: ActivityView
  recording: boolean
}) {
  const text = activityLabels()
  const { paused, arrived, updated, showLatest } = view
  const changes = [
    arrived > 0 && text.newRows(arrived),
    updated > 0 && text.changes(updated),
  ]
    .filter(Boolean)
    .join(" · ")
  const LatestIcon = view.newestFirst ? ArrowUpToLineIcon : ArrowDownToLineIcon
  return (
    <div className="flex min-w-0 items-center gap-1">
      {recording && (
        <Button
          size="sm"
          variant="ghost"
          className="px-2 aria-pressed:bg-accent aria-pressed:text-brand-ink"
          aria-pressed={paused}
          onClick={paused ? view.resume : view.pause}
          disabled={!view.entries.length}
          aria-label={paused ? text.resume : text.pause}
          title={paused ? text.resume : text.pauseHint}
        >
          {paused ? <PlayIcon /> : <PauseIcon />}
          <span className="@max-[66rem]/log:sr-only">
            {paused ? text.resume : text.pause}
          </span>
        </Button>
      )}
      {showLatest && (
        <Button
          size="sm"
          variant="ghost"
          onClick={view.resume}
          title={text.follow}
          aria-label={text.follow}
          className="min-w-0 shrink px-1.5 text-brand-ink tabular-nums"
        >
          <LatestIcon />
          {changes ? (
            <span className="truncate">{changes}</span>
          ) : (
            <span className="@max-[36rem]/log:hidden">{text.follow}</span>
          )}
        </Button>
      )}
      {paused && changes && (
        <span
          role="status"
          title={changes}
          className="truncate text-xs font-medium text-brand-ink tabular-nums"
        >
          {changes}
        </span>
      )}
    </div>
  )
}

export default function ActivityPage() {
  const text = activityLabels()
  const { snapshot, send, disconnected, reconnect } = useActivity()
  const view = useActivityView(snapshot)
  const { matches, entries } = view
  const [fold, setFold] = useState(false)
  const foldLabel =
    currentLanguage() === "zh-CN" ? "折叠连续重复日志" : "Fold repeated entries"
  const display =
    fold && !view.inChain
      ? foldRepeats(view.visible, view.selected)
      : view.visible.map((entry) => ({ entry, count: 1 }))
  const [verbose, setVerbose] = useState(false)
  const [preview, setPreview] = useState<{
    report: ReturnType<typeof prepareReport>
    limitMb: number
  }>()
  const recording = snapshot?.recording ?? false
  const version = browser.runtime.getManifest().version
  const context = {
    total: entries.length,
    dropped: view.dropped,
    paused: view.frozen,
    memoryOnly: !!snapshot?.memoryOnly,
  }
  useEffect(() => {
    if (
      !snapshot?.entries.length ||
      (preview && snapshot.limitMb < preview.limitMb)
    )
      setPreview(undefined)
  }, [snapshot?.entries.length, snapshot?.limitMb, preview])
  async function copy(content: string) {
    try {
      await navigator.clipboard.writeText(content)
      notify(text.copied, "success")
    } catch (error) {
      notifyError(error)
    }
  }
  const noReport = !matches.length
  return (
    <div className="@container/log flex min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-1 px-2 py-1.5 @min-[40rem]/log:gap-3 @max-[24rem]/log:[&>header]:basis-full">
        <PageHeader title={activityTitle()} />
        <div className="flex min-w-36 flex-1 items-center gap-1">
          {disconnected ? (
            <>
              <span role="status" className="text-sm text-muted-foreground">
                {text.disconnected}
              </span>
              <Button size="sm" variant="outline" onClick={reconnect}>
                {text.reconnect}
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              className="px-2 aria-pressed:text-destructive aria-pressed:hover:bg-destructive/10"
              aria-label={recording ? text.stop : text.start}
              aria-pressed={recording}
              title={recording ? text.stop : text.start}
              disabled={!snapshot}
              onClick={() => send(recording ? "stop" : "start")}
            >
              {recording ? (
                <SquareIcon className="size-2.5 fill-current" />
              ) : (
                <CircleIcon className="size-2.5 fill-current text-destructive" />
              )}
              <span className="@max-[30rem]/log:hidden">
                {recording ? text.stop : text.start}
              </span>
            </Button>
          )}
          {!disconnected && (
            <LogLevelSelect className="h-7 shrink-0 gap-1 border-transparent px-1.5 font-mono text-xs hover:bg-muted data-[size=default]:h-7 dark:bg-transparent" />
          )}
          {!disconnected && (recording || view.showLatest) && (
            <ScrollControls view={view} recording={recording} />
          )}
        </div>
        {!disconnected && (
          <div className="ml-auto flex items-center gap-0.5 text-muted-foreground">
            <LogAction
              icon={Trash2Icon}
              label={text.clear}
              disabled={!entries.length}
              onClick={() => {
                send("clear")
                view.reset()
              }}
            />
            <LogAction
              icon={EyeIcon}
              label={text.preview}
              disabled={noReport}
              onClick={() => {
                if (snapshot)
                  setPreview({
                    report: prepareReport(matches, version, context),
                    limitMb: snapshot.limitMb,
                  })
              }}
            />
            <LogAction
              icon={ScrollTextIcon}
              label={text.copyText}
              disabled={noReport}
              onClick={() =>
                void copy(activityText(matches, version, currentLanguage()))
              }
            />
            <LogAction
              icon={DownloadIcon}
              label={text.download}
              disabled={noReport}
              onClick={() =>
                downloadActivity(
                  prepareReport(matches, version, context),
                  "text",
                )
              }
            />
            <LogAction
              icon={CopyIcon}
              label={text.copy}
              disabled={noReport}
              onClick={() =>
                void copy(activityReport(matches, version, context))
              }
            />
          </div>
        )}
      </div>
      <ActivityFilters
        view={view}
        verbose={verbose}
        toggleVerbose={() => setVerbose(!verbose)}
      />
      {(view.canReset ||
        snapshot?.memoryOnly ||
        snapshot?.preferencesError) && (
        <div className="flex flex-wrap items-center gap-2 border-b px-3 py-1.5 text-xs">
          {view.inChain && (
            <Button size="xs" variant="ghost" onClick={view.back}>
              <ArrowLeftIcon />
              {text.back}
            </Button>
          )}
          {view.canReset && !!matches.length && (
            <Button size="xs" variant="ghost" onClick={view.reset}>
              {text.reset}
            </Button>
          )}
          {snapshot?.preferencesError && (
            <span role="status" className="text-destructive">
              {text.preferencesError}
            </span>
          )}
          {snapshot?.memoryOnly && (
            <span role="status" className="text-destructive">
              {text.memoryOnly}
            </span>
          )}
        </div>
      )}
      {matches.length ? (
        <section
          ref={view.viewport}
          aria-label={text.title}
          className="relative min-h-36 flex-1 overflow-auto py-1.5 [contain:size] [overflow-anchor:none] [scrollbar-gutter:stable]"
        >
          <div>
            {display.map(({ entry, count }) => (
              <ActivityRow
                key={entry.id}
                entry={entry}
                repeats={count}
                verbose={verbose}
                finding={view.finding(entry)}
                chain={entry.id === view.selected ? view.chain : undefined}
                inChain={view.inChain}
                previous={
                  entry.id === view.selected ? view.previous : undefined
                }
                copyRow={() =>
                  void copy(activityText([entry], version, currentLanguage()))
                }
                showRelated={view.related}
                expanded={entry.id === view.selected}
                newestFirst={view.newestFirst}
                toggle={() => view.toggle(entry.id)}
              />
            ))}
          </div>
        </section>
      ) : (
        <div className="flex min-h-36 flex-1 flex-col items-center justify-center gap-3 p-4 text-center">
          {entries.length ? (
            <>
              <h3 className="font-medium">{text.noMatches}</h3>
              <Button size="sm" variant="outline" onClick={view.reset}>
                {text.reset}
              </Button>
            </>
          ) : (
            <h3 className="text-base font-medium">
              {recording ? text.waiting : text.empty}
            </h3>
          )}
        </div>
      )}
      <footer className="flex flex-wrap items-center gap-x-2 border-t px-3 py-1 text-xs text-muted-foreground tabular-nums">
        {view.range.pages > 1 ? (
          <ActivityRange
            {...view.range}
            total={matches.length}
            onChange={view.page}
          />
        ) : (
          <span>
            {matches.length !== entries.length
              ? `${matches.length} / ${entries.length}`
              : text.retained(matches.length.toLocaleString(currentLanguage()))}
          </span>
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={foldLabel}
          title={foldLabel}
          aria-pressed={fold}
          disabled={view.inChain}
          className="aria-pressed:bg-accent aria-pressed:text-brand-ink"
          onClick={() => setFold(!fold)}
        >
          <LayersIcon />
        </Button>
        {entries.length > 0 && <ActivityTimings view={view} />}
        <FieldHelp name={text.privacyTitle} hint={text.privacy} />
        {snapshot && (
          <ActivitySettings
            key={snapshot.limitMb}
            snapshot={snapshot}
            onApply={(limitMb) => send({ limitMb })}
          />
        )}
      </footer>
      <ActivityPreview
        report={preview?.report}
        onClose={() => setPreview(undefined)}
        copy={copy}
      />
    </div>
  )
}
