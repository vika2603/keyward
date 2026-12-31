import * as Icons from "lucide-react"
import { useEffect, useRef } from "react"
import { ChoiceSelect } from "@/components/keyward/choice-select"
import { Button, ToolButton } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { FieldHelp } from "../field-help"
import { activityLabels } from "./activity-labels"
import type { ActivityView } from "./use-activity-view"

const channels = [
  "runtime",
  "match",
  "http",
  "apple",
  "page",
  "clipboard",
  "worker",
] as const

export function ActivityFilters(props: {
  view: ActivityView
  verbose: boolean
  toggleVerbose: () => void
}) {
  const { view } = props
  const text = activityLabels()
  const { filter, changeFilter } = view
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (
        event.key !== "/" ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.isComposing ||
        event.target instanceof HTMLInputElement ||
        document.querySelector('[role="dialog"],[role="listbox"]')
      )
        return
      event.preventDefault()
      input.current?.focus()
      input.current?.select()
    }
    window.addEventListener("keydown", shortcut)
    return () => window.removeEventListener("keydown", shortcut)
  }, [])
  function clear() {
    changeFilter({ query: "" })
    input.current?.focus()
  }
  return (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-1.5 border-b px-2 pb-1.5">
      <div className="relative min-w-0 grow basis-full @min-[45rem]/log:basis-52">
        <Icons.Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" />
        <Input
          ref={input}
          value={filter.query}
          onChange={(event) => changeFilter({ query: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault()
              if (filter.query) clear()
              else input.current?.blur()
            }
          }}
          placeholder={text.placeholder}
          aria-label={text.search}
          autoComplete="off"
          spellCheck={false}
          className="border-transparent bg-muted pr-9 pl-8"
        />
        <div className="absolute inset-y-0 right-1 flex items-center">
          {filter.query ? (
            <ToolButton
              size="icon-xs"
              aria-label={text.clearSearch}
              onClick={clear}
            >
              <Icons.X />
            </ToolButton>
          ) : (
            <FieldHelp name={text.search} hint={text.searchHelp} />
          )}
        </div>
      </div>
      <ChoiceSelect
        value={filter.channel}
        label={text.channel}
        onChange={(channel) => changeFilter({ channel })}
        className="border-transparent px-1.5 text-[13px] hover:bg-muted @max-[28rem]/log:max-w-28"
        names={[
          ["all", text.all],
          ...channels.map((key) => [key, text[key]] as const),
        ]}
      />
      {(["WARN", "ERROR"] as const).map((level) => (
        <Button
          key={level}
          variant="ghost"
          size="sm"
          aria-pressed={filter.severity === level}
          title={level === "ERROR" ? text.failures : text.warnings}
          onClick={() =>
            changeFilter({
              severity: filter.severity === level ? undefined : level,
            })
          }
          className={
            level === "ERROR"
              ? "px-1.5 aria-pressed:bg-destructive/10 aria-pressed:text-destructive"
              : "px-1.5 aria-pressed:bg-amber-500/10"
          }
        >
          {level === "ERROR" ? (
            <Icons.CircleAlert className="text-destructive" />
          ) : (
            <Icons.TriangleAlert className="text-amber-600 dark:text-amber-400" />
          )}
          <span className="@max-[32rem]/log:sr-only">
            {level === "ERROR" ? text.failures : text.warnings}{" "}
          </span>
          {level === "ERROR" ? view.errors : view.warnings}
        </Button>
      ))}
      <Button
        size="sm"
        variant="ghost"
        aria-pressed={props.verbose}
        title={text.verbose}
        className="ml-auto px-1.5 aria-pressed:bg-accent aria-pressed:text-brand-ink"
        onClick={props.toggleVerbose}
      >
        <Icons.ListTree className="@min-[32rem]/log:hidden" />
        <span className="@max-[32rem]/log:sr-only">{text.verbose}</span>
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="px-1.5"
        title={view.newestFirst ? text.newestFirst : text.newestLast}
        onClick={view.reverse}
      >
        {view.newestFirst ? (
          <Icons.ArrowUpNarrowWide />
        ) : (
          <Icons.ArrowDownNarrowWide />
        )}
        <span className="@max-[32rem]/log:sr-only">
          {view.newestFirst ? text.newestFirst : text.newestLast}
        </span>
      </Button>
    </div>
  )
}
