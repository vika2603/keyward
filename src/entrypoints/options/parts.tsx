import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import {
  segmentIndicator,
  segmentItem,
  segmentTrack,
} from "@/components/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { cn } from "@/lib/utils"

export function PageHeader({
  title,
  description,
}: {
  title: string
  description?: string
}) {
  return (
    <header className="flex flex-col gap-1.5">
      <h1 className="text-2xl leading-8 font-semibold tracking-tight">
        {title}
      </h1>
      {description && (
        <p className="text-sm text-muted-foreground">{description}</p>
      )}
    </header>
  )
}

export function Section({
  title,
  action,
  children,
}: {
  title: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

export function Card({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border border-border bg-card shadow-xs",
        className,
      )}
    >
      {children}
    </div>
  )
}

/** One setting: its name and description on the left, its control on the right. */
export function Option({
  name,
  description,
  children,
  className,
}: {
  name: ReactNode
  description?: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t px-5 py-4 first:border-t-0",
        className,
      )}
    >
      <div className="flex min-w-0 shrink grow basis-[260px] flex-col gap-0.5">
        <span className="text-sm font-medium">{name}</span>
        {description && (
          <span className="text-[0.8125rem] leading-5 text-muted-foreground">
            {description}
          </span>
        )}
      </div>
      {children}
    </div>
  )
}

/** The label toggles the switch. Its explanatory text stays selectable without changing a setting. */
export function SwitchOption({
  switchRef,
  name,
  description,
  checked,
  onCheckedChange,
}: {
  name: string
  description?: ReactNode
  checked: boolean
  switchRef?: (element: HTMLElement | null) => void
  onCheckedChange: (checked: boolean) => void
}) {
  const id = useId()
  const descriptionId = `${id}-description`
  return (
    <Option
      name={
        <label htmlFor={id} className="cursor-pointer">
          {name}
        </label>
      }
      description={description && <span id={descriptionId}>{description}</span>}
    >
      <Switch
        ref={switchRef}
        id={id}
        aria-label={name}
        aria-describedby={description ? descriptionId : undefined}
        checked={checked}
        onCheckedChange={onCheckedChange}
      />
    </Option>
  )
}

/**
 * A choice among a few values, drawn as a row of toggle buttons on a track, like a tab list. The
 * pressed button stays pressed when clicked again, as one value is always chosen.
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T
  options: readonly (readonly [T, string])[]
  onChange: (value: T) => void
  label: string
}) {
  const group = useRef<HTMLDivElement>(null)
  const pressedBox = usePressedBox(group, value)
  return (
    <ToggleGroup
      ref={group}
      aria-label={label}
      value={[value]}
      onValueChange={([chosen]) => {
        const option = options.find(([optionValue]) => optionValue === chosen)
        if (option) onChange(option[0])
      }}
      className={cn(segmentTrack, "max-w-full min-w-0")}
    >
      {/* Before the options, so they paint over it. */}
      {pressedBox && (
        <span
          aria-hidden="true"
          className={segmentIndicator}
          style={pressedBox}
        />
      )}
      {options.map(([optionValue, text]) => (
        <ToggleGroupItem
          key={optionValue}
          value={optionValue}
          data-value={optionValue}
          className={cn(
            segmentItem,
            "shrink aria-pressed:border-transparent aria-pressed:bg-transparent",
          )}
        >
          {text}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

/**
 * Where the pressed option sits within a segmented control, for the background that slides under
 * it as the tab list's does. It is measured again when the control changes size.
 */
function usePressedBox(
  group: RefObject<HTMLElement | null>,
  value: string,
): CSSProperties | null {
  const [box, setBox] = useState<CSSProperties | null>(null)
  useLayoutEffect(() => {
    const root = group.current
    if (!root) return
    const measure = () => {
      const pressed = root.querySelector<HTMLElement>(
        `[data-value="${CSS.escape(value)}"]`,
      )
      setBox(
        pressed && {
          left: pressed.offsetLeft,
          top: pressed.offsetTop,
          width: pressed.offsetWidth,
          height: pressed.offsetHeight,
        },
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    return () => observer.disconnect()
  }, [group, value])
  return box
}

/** The label of a value in a list of values and their labels. */
export function nameOf<T>(
  names: readonly (readonly [T, string])[],
  value: T,
): string {
  return names.find(([candidate]) => candidate === value)?.[1] ?? ""
}

/** A choice among values of any kind, drawn as a select; the values become strings only on the way through. */
export function ChoiceSelect<T extends string | number>({
  names,
  value,
  onChange,
  label,
  id,
  className,
}: {
  names: readonly (readonly [T, string])[]
  value: T
  onChange: (value: T) => void
  label: string
  /** The trigger's id, for a visible label. */
  id?: string
  className?: string
}) {
  return (
    <Select
      value={String(value)}
      onValueChange={(next) => {
        const found = names.find(([candidate]) => String(candidate) === next)
        if (found) onChange(found[0])
      }}
      items={names.map(([candidate, text]) => ({
        value: String(candidate),
        label: text,
      }))}
    >
      <SelectTrigger id={id} aria-label={label} className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="w-max min-w-[calc(var(--anchor-width)-2px)] max-w-[calc(100vw-2rem)]">
        <SelectGroup>
          {names.map(([candidate, text]) => (
            <SelectItem key={String(candidate)} value={String(candidate)}>
              <span className="whitespace-normal [overflow-wrap:anywhere]">
                {text}
              </span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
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
