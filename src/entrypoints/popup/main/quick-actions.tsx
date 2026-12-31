import {
  ArrowRightIcon,
  type LucideIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { useId, useLayoutEffect, useRef, useState } from "react"
import { ToolButton } from "@/components/ui/button"
import { t } from "@/lib/i18n"

export type QuickAction = { label: string; Icon: LucideIcon; run: () => void }

export function isQuickShortcut(event: KeyboardEvent) {
  return (
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === "k"
  )
}

/** Command text stays here until the user explicitly chooses the vault search. */
export function QuickActions(props: {
  actions: (text: string) => QuickAction[]
  search?: (query: string) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const [opener] = useState(() => document.activeElement)
  const [value, setValue] = useState("")
  const [index, setIndex] = useState(0)
  const id = useId()
  const text = value.trim()
  const choices = props.actions(text)
  const { search: find } = props
  if (find) {
    const search = {
      label: text ? t("popup.quick.search", { text }) : t("popup.main.search"),
      Icon: SearchIcon,
      run: () => find(text),
    }
    if (text) choices.push(search)
    else choices.unshift(search)
  }
  const active = Math.min(index, choices.length - 1)

  useLayoutEffect(() => {
    const node = dialog.current
    node?.showModal()
    field.current?.focus()
    return () => node?.close()
  }, [])
  useLayoutEffect(() => {
    document
      .getElementById(`${id}-${active}`)
      ?.scrollIntoView({ block: "nearest" })
  }, [id, active])

  const close = (action?: QuickAction) => {
    dialog.current?.close()
    if (opener instanceof HTMLElement) opener.focus({ preventScroll: true })
    props.onClose()
    action?.run()
  }
  const title = t("popup.quick.title")
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      className="quick-actions mx-auto mt-[min(12dvh,5rem)] w-[calc(100%-2rem)] max-w-md rounded-xl border bg-popover p-0 text-popover-foreground shadow-xl backdrop:bg-black/25"
      onCancel={() => close()}
      onClick={(event) => {
        if (event.target === event.currentTarget) close()
      }}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.nativeEvent.isComposing) return
        if (event.key === "Escape" || isQuickShortcut(event.nativeEvent)) {
          event.preventDefault()
          if (!event.repeat) close()
        } else if (event.key === "Enter" && event.target === field.current) {
          event.preventDefault()
          if (choices[active]) close(choices[active])
        } else if (
          choices.length &&
          (event.key === "ArrowUp" || event.key === "ArrowDown")
        ) {
          event.preventDefault()
          field.current?.focus()
          const step = event.key === "ArrowUp" ? -1 : 1
          setIndex((active + step + choices.length) % choices.length)
        }
      }}
    >
      <div className="flex items-center gap-2 border-b px-3 py-2.5">
        <SearchIcon className="size-4 text-brand-ink" aria-hidden="true" />
        <input
          ref={field}
          role="combobox"
          aria-label={title}
          aria-expanded="true"
          aria-controls={id}
          aria-activedescendant={active < 0 ? undefined : `${id}-${active}`}
          autoComplete="off"
          spellCheck={false}
          placeholder={title}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none"
          value={value}
          onChange={(event) => {
            setValue(event.target.value)
            setIndex(0)
          }}
        />
        <ToolButton actionLabel={t("common.close")} onClick={() => close()}>
          <XIcon />
        </ToolButton>
      </div>
      <div
        role="listbox"
        aria-label={title}
        id={id}
        className="max-h-[60dvh] overflow-auto p-1.5"
      >
        {choices.map(({ label, Icon }, i) => (
          <button
            type="button"
            key={label}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === active}
            tabIndex={-1}
            className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-muted aria-selected:bg-accent aria-selected:text-brand-ink"
            onMouseDown={(event) => event.preventDefault()}
            onPointerMove={() => setIndex(i)}
            onClick={() => close(choices[i])}
          >
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {i === active && (
              <ArrowRightIcon aria-hidden="true" className="size-4 shrink-0" />
            )}
          </button>
        ))}
        {!choices.length && (
          <p className="p-4 text-center text-sm text-muted-foreground">
            {t("popup.main.noMatches")}
          </p>
        )}
      </div>
    </dialog>
  )
}
