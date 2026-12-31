import { SettingsIcon, TriangleAlertIcon } from "lucide-react"
import { useId, useState } from "react"
import { ChoiceSelect } from "@/components/keyward/choice-select"
import { Button } from "@/components/ui/button"
import * as Dialog from "@/components/ui/dialog"
import { Label } from "@/components/ui/field"
import { type ActivitySnapshot, MAX_ENTRIES, MEBIBYTE } from "@/lib/diagnostics"
import { currentLanguage } from "@/lib/i18n"
import { DEFAULT_LOG_MB, LOG_CAPACITIES } from "@/lib/log-settings"
import { activityLabels } from "./activity-labels"

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < MEBIBYTE) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / MEBIBYTE).toFixed(2)} MiB`
}

export function ActivitySettings(props: {
  snapshot: ActivitySnapshot
  onApply: (limitMb: number) => void
}) {
  const text = activityLabels()
  const language = currentLanguage()
  const id = useId()
  const { limitMb, bytesUsed, entries, dropped } = props.snapshot
  const [open, setOpen] = useState(false)
  const [limit, setLimit] = useState(limitMb)
  const used = `${formatSize(bytesUsed)} / ${limitMb} MiB`
  const estimate =
    bytesUsed &&
    Math.min(
      MAX_ENTRIES,
      Math.floor((entries.length * limit * MEBIBYTE) / bytesUsed),
    )
  const trimming = bytesUsed > limit * MEBIBYTE
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (next) setLimit(limitMb)
        setOpen(next)
      }}
    >
      <Dialog.Trigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto tabular-nums"
            actionLabel={text.settings}
          />
        }
      >
        {used}
        <SettingsIcon />
      </Dialog.Trigger>
      <Dialog.Content className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-md">
        <Dialog.Header className="pr-6">
          <Dialog.Title>{text.settings}</Dialog.Title>
          <Dialog.Description className="leading-5">
            {text.retention}
          </Dialog.Description>
        </Dialog.Header>
        <div className="flex flex-col gap-2 rounded-lg bg-muted/60 p-3 tabular-nums">
          <div className="flex flex-wrap items-center justify-between gap-1 font-medium">
            <span>{text.usage}</span>
            <span>{used}</span>
          </div>
          <div
            className="h-1.5 overflow-hidden rounded-full bg-foreground/10"
            aria-hidden="true"
          >
            <div
              className="h-full rounded-full bg-brand-ink"
              style={{ width: `${(100 * bytesUsed) / (limitMb * MEBIBYTE)}%` }}
            />
          </div>
          <div className="flex flex-wrap justify-between gap-x-2 text-xs text-muted-foreground">
            <span>
              {text.retained(entries.length.toLocaleString(language))}
            </span>
            <span>
              {dropped.toLocaleString(language)} {text.replaced}
            </span>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor={id}>{text.limit}</Label>
            <ChoiceSelect
              id={id}
              label={text.limit}
              className="w-40"
              names={LOG_CAPACITIES.map((size) => [
                size,
                `${size} MiB${size === DEFAULT_LOG_MB ? ` (${text.defaultLimit})` : ""}`,
              ])}
              value={limit}
              onChange={setLimit}
            />
          </div>
          <div className="text-sm leading-5 text-muted-foreground">
            {estimate > 0 && (
              <p>{text.estimate(estimate.toLocaleString(language))}</p>
            )}
            <p>{text.count}</p>
          </div>
          {trimming && (
            <p
              role="status"
              className="flex items-start gap-2 rounded-md bg-amber-500/10 p-2 text-sm text-amber-800 dark:text-amber-300"
            >
              <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
              {text.trim}
            </p>
          )}
        </div>
        <Dialog.Footer className="flex-row justify-end">
          <Button variant="outline" onClick={() => setOpen(false)}>
            {text.cancel}
          </Button>
          <Button
            disabled={limit === limitMb}
            onClick={() => {
              props.onApply(limit)
              setOpen(false)
            }}
          >
            {text.apply}
          </Button>
        </Dialog.Footer>
      </Dialog.Content>
    </Dialog.Root>
  )
}
