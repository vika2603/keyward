import {
  type ReactNode,
  startTransition,
  useCallback,
  useId,
  useOptimistic,
  useRef,
  useState,
} from "react"
import * as Collapsible from "@/components/ui/collapsible"
import { Switch } from "@/components/ui/switch"
import { segmentItem, segmentTrack } from "@/components/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle"
import { cn } from "@/lib/utils"
import { inPanel, usePageReady } from "./navigation"

export function PageHeader(props: { title: string; children?: ReactNode }) {
  usePageReady()
  if (inPanel) return null
  return (
    <header className="flex items-center justify-between">
      <h1 className="text-2xl leading-8 font-semibold tracking-tight">
        {props.title}
      </h1>
      {props.children}
    </header>
  )
}

export function OptionGroup(props: {
  title: ReactNode
  description?: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="grid grid-cols-[minmax(0,1fr)_auto] items-start border-t py-4 first:border-t-0 @min-[42rem]/settings:grid-cols-[12.5rem_minmax(0,1fr)_auto]">
      <h2 className="flex min-h-8 items-center gap-2.5 text-[17px] leading-6 font-semibold tracking-tight @min-[42rem]/settings:min-h-15 @min-[42rem]/settings:pr-6">
        {props.title}
      </h2>
      {props.description && (
        <p className="col-span-full self-center py-2 text-sm text-muted-foreground @min-[42rem]/settings:col-start-2 @min-[42rem]/settings:col-end-3 @min-[42rem]/settings:row-start-1">
          {props.description}
        </p>
      )}
      {props.action && (
        <div className="-col-start-2 row-start-1 flex items-center self-center pl-3">
          {props.action}
        </div>
      )}
      <div className="@container/settings col-span-full min-w-0 @min-[42rem]/settings:col-start-2">
        {props.children}
      </div>
    </section>
  )
}

/** Keep dependent settings in the layout until their closing transition ends. */
export function DependentOptions({
  open,
  children,
}: {
  open: boolean
  children: ReactNode
}) {
  return (
    <Collapsible.Root open={open}>
      <Collapsible.Content inert={!open} aria-hidden={!open}>
        {children}
      </Collapsible.Content>
    </Collapsible.Root>
  )
}

/** One setting: its name and description on the left, its control on the right. */
export function Option(props: {
  name: ReactNode
  description?: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-6 gap-y-2 @max-[480px]/settings:gap-x-3 has-[>[data-slot=switch]]:flex-nowrap",
        "min-h-15 py-3.5",
        props.className,
      )}
    >
      <div
        className={cn(
          "flex min-w-0 grow flex-col gap-0.5 [overflow-wrap:anywhere]",
          props.description && "basis-[260px]",
        )}
      >
        <span className="text-sm font-medium">{props.name}</span>
        {props.description && (
          <span className="text-[0.8125rem] leading-5 text-muted-foreground">
            {props.description}
          </span>
        )}
      </div>
      {props.children}
    </div>
  )
}

/** The label toggles the switch. Its explanatory text stays selectable without changing a setting. */
export function SwitchOption(props: {
  name: string
  description?: ReactNode
  checked: boolean
  switchRef?: (element: HTMLElement | null) => void
  onCheckedChange: (checked: boolean) => undefined | Promise<unknown>
}) {
  // Move the thumb immediately. Only storage can confirm a switch's checked state.
  const [preview, setPreview] = useOptimistic(props.checked)
  const id = useId()
  const descriptionId = `${id}-description`
  return (
    <Option
      name={
        <label htmlFor={id} className="cursor-pointer">
          {props.name}
        </label>
      }
      description={
        props.description && <span id={descriptionId}>{props.description}</span>
      }
    >
      <Switch
        ref={props.switchRef}
        id={id}
        aria-label={props.name}
        aria-describedby={props.description ? descriptionId : undefined}
        checked={props.checked}
        aria-busy={preview !== props.checked || undefined}
        onCheckedChange={() =>
          startTransition(async () => {
            setPreview(!preview)
            await props.onCheckedChange(!preview)
          })
        }
      />
    </Option>
  )
}

/**
 * A choice among a few values, drawn as a row of toggle buttons on a track, like a tab list. The
 * pressed button stays pressed when clicked again, as one value is always chosen.
 */
export function Segmented<T extends string>(props: {
  value: T
  options: readonly (readonly [T, string])[]
  onChange: (value: T) => void
  label: string
}) {
  const { onChange } = props
  return (
    <ToggleGroup
      aria-label={props.label}
      value={[props.value]}
      onValueChange={([chosen]) => {
        const option = props.options.find(
          ([optionValue]) => optionValue === chosen,
        )
        if (option) onChange(option[0])
      }}
      className={cn(
        segmentTrack,
        "max-w-full min-w-0 @max-[345px]/settings:w-full",
      )}
    >
      {props.options.map(([optionValue, text]) => (
        <ToggleGroupItem
          key={optionValue}
          value={optionValue}
          data-value={optionValue}
          className={cn(
            segmentItem,
            "shrink @max-[345px]/settings:grow @max-[440px]/settings:px-1.5 @max-[440px]/settings:text-xs",
          )}
        >
          {text}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

/** The label of a value in a list of values and their labels. */
export function nameOf<T>(
  names: readonly (readonly [T, string])[],
  value: T,
): string {
  return names.find(([candidate]) => candidate === value)?.[1] ?? ""
}

/**
 * Moves the focus from a row about to be deleted to the edit button of the next row, else of the
 * previous one, else to the first button of the row's section, which adds to its list.
 */
export function moveFocusOffRow(row: HTMLElement | null): void {
  const neighbor = row?.nextElementSibling ?? row?.previousElementSibling
  // A row's buttons come last in it, the edit button first.
  const target =
    neighbor?.lastElementChild?.querySelector("button") ??
    row?.closest("section")?.querySelector("button")
  target?.focus()
}

/**
 * Starts a dialog's fields afresh at each opening. `opening` is what the dialog shows, null while
 * it is closed; `reset` sets the fields from a new one, during render, so the first frame of the
 * dialog already shows them. Returns the last opening, which stays while the dialog fades out
 * after closing.
 */
export function useDialogOpening<T>(
  opening: T | null,
  reset?: (opening: T) => void,
): T | null {
  const [current, setCurrent] = useState<T | null>(null)
  const [last, setLast] = useState<T | null>(null)
  if (opening !== current) {
    setCurrent(opening)
    if (opening !== null) {
      setLast(opening)
      reset?.(opening)
    }
  }
  return opening ?? last
}

/** Move focus at mount, before the modal hides its background from assistive technology. */
export function useEditorFocus() {
  const finalFocus = useRef<HTMLElement | null>(null)
  const focusForm = useCallback((form: HTMLFormElement | null) => {
    if (!form || form.contains(document.activeElement)) return
    const opener = document.activeElement
    // Menu items disappear during the transition. Their menu is labelled by
    // the row button, which is still available when the editor closes.
    const trigger = opener
      ?.closest('[role="menu"]')
      ?.getAttribute("aria-labelledby")
    const target = trigger ? document.getElementById(trigger) : opener
    finalFocus.current = target instanceof HTMLElement ? target : null
    form
      .querySelector<HTMLInputElement>('input:not([type="hidden"]):enabled')
      ?.focus({ preventScroll: true })
  }, [])
  return { focusForm, finalFocus }
}
