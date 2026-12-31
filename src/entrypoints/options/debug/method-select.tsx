import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { labels, methodPurpose } from "./messages"
import { type Method, methods, type Transport } from "./request"

export function MethodSelect(props: {
  id: string
  selected?: Method
  onSelect: (cmd: string, kind?: Transport) => void
}) {
  const text = labels()
  return (
    <Select
      value={props.selected?.name ?? "custom"}
      onValueChange={(value) => {
        const method = methods.find((item) => item.name === value)
        if (method) props.onSelect(String(method.cmd), method.kind)
        else if (value === "custom") props.onSelect("")
      }}
    >
      <SelectTrigger id={props.id} aria-label={text.method} className="w-full">
        <SelectValue>
          {props.selected ? (
            <>
              <span className="shrink-0 font-medium">
                {methodPurpose(props.selected.cmd)}
              </span>
              <span className="truncate font-mono text-xs text-muted-foreground">
                {props.selected.name}
              </span>
            </>
          ) : (
            text.custom
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectContent
        align="start"
        alignItemWithTrigger={false}
        className="w-[max(25rem,var(--anchor-width))] max-w-[calc(100vw-2rem)]"
      >
        <SelectGroup>
          {methods.map((item) => (
            <SelectItem key={item.name} value={item.name} className="py-1.5">
              <span className="w-6 shrink-0 text-center font-mono text-xs text-muted-foreground">
                {item.cmd}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium">{methodPurpose(item.cmd)}</span>
                <span className="truncate font-mono text-xs text-muted-foreground">
                  {item.name}
                </span>
              </span>
              <span className="text-xs text-muted-foreground">
                {text[item.kind]}
              </span>
            </SelectItem>
          ))}
          <SelectItem value="custom" className="border-t py-2 pl-9">
            {text.custom}
          </SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
