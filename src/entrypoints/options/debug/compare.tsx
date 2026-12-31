import { GitCompareArrowsIcon } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { type Change, comparison } from "./comparison"
import { labels } from "./messages"
import type { Entry } from "./use-protocol"

function Changes({ title, fields }: { title: string; fields: Change[] }) {
  const text = labels()
  return (
    <div className="flex flex-wrap items-baseline gap-1.5">
      <span className="mr-1 font-medium">{title}</span>
      {!fields.length && (
        <span className="text-muted-foreground">{text.unchanged}</span>
      )}
      {fields.map(({ field, kind }) => (
        <span
          key={field}
          className="min-w-0 rounded-md border bg-card px-1.5 py-0.5 text-muted-foreground [overflow-wrap:anywhere]"
        >
          {text[kind]}{" "}
          <span className="font-mono text-foreground">{field}</span>
        </span>
      ))}
    </div>
  )
}

export function Compare(props: { previous: Entry; entry: Entry }) {
  const text = labels()
  const [open, setOpen] = useState(false)
  const diff = open && comparison(props.previous, props.entry)
  return (
    <div className="px-3 py-2">
      <Button
        variant="ghost"
        size="xs"
        className="text-brand-ink"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <GitCompareArrowsIcon />
        {text.compare} #{props.previous.sequence}
      </Button>
      {diff && (
        <div className="flex flex-col gap-2 px-2 pt-2 pb-1 text-xs">
          <Changes title={text.request} fields={diff.request} />
          {diff.response && (
            <Changes title={text.response} fields={diff.response} />
          )}
          {!diff.response && props.entry.request.kind !== "rawPost" && (
            <p className="text-muted-foreground">
              {props.previous.status === "cancelled" &&
              props.entry.status === "cancelled"
                ? text.bothCancelled
                : text.noResponseComparison}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
