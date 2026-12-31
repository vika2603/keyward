import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { ToolButton } from "@/components/ui/button"
import { activityLabels } from "./activity-labels"

export const PAGE_SIZE = 100

export function ActivityPager(props: {
  page: number
  total: number
  onChange: (page: number) => void
}) {
  const start = props.page * PAGE_SIZE
  return (
    <ActivityRange
      start={start}
      end={Math.min(props.total, start + PAGE_SIZE)}
      total={props.total}
      onChange={(delta) => props.onChange(props.page + delta)}
    />
  )
}

export function ActivityRange(props: {
  start: number
  end: number
  total: number
  onChange: (delta: 1 | -1) => void
}) {
  const { onChange } = props
  if (props.total <= PAGE_SIZE) return null
  const text = activityLabels()
  return (
    <div className="flex items-center gap-2 text-xs tabular-nums text-muted-foreground">
      <ToolButton
        size="icon-xs"
        aria-label={text.previous}
        disabled={!props.start}
        onClick={() => onChange(-1)}
      >
        <ChevronLeftIcon />
      </ToolButton>
      <span>
        {props.start + 1}–{props.end} / {props.total}
      </span>
      <ToolButton
        size="icon-xs"
        aria-label={text.next}
        disabled={props.end === props.total}
        onClick={() => onChange(1)}
      >
        <ChevronRightIcon />
      </ToolButton>
    </div>
  )
}
