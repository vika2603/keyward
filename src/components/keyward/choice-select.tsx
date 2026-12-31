import { SelectList } from "@/components/ui/select"
/** A choice among values of any kind, drawn as a select; the values become strings only on the way through. */
export function ChoiceSelect<T extends string | number>(props: {
  names: readonly (readonly [T, string])[]
  value: T
  onChange: (value: T) => void
  label: string
  /** The trigger's id, for a visible label. */
  id?: string
  className?: string
  disabled?: boolean
}) {
  const { names, value, onChange, ...select } = props
  return (
    <SelectList
      {...select}
      value={String(value)}
      onValueChange={(next) => {
        const found = names.find(([candidate]) => String(candidate) === next)
        if (found) onChange(found[0])
      }}
      items={names.map(([candidate, text]) => ({
        value: String(candidate),
        label: text,
      }))}
      listClassName="w-max min-w-[calc(var(--anchor-width)-2px)] max-w-[calc(100vw-2rem)]"
      renderLabel={(text) => (
        <span className="whitespace-normal [overflow-wrap:anywhere]">
          {text}
        </span>
      )}
    />
  )
}
