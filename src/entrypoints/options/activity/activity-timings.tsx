import { ChartNoAxesColumnIcon } from "lucide-react"
import { useState } from "react"
import { ToolButton } from "@/components/ui/button"
import * as Dialog from "@/components/ui/dialog"
import { currentLanguage } from "@/lib/i18n"
import { timings } from "./activity-summary"
import type { ActivityView } from "./use-activity-view"

export function ActivityTimings({ view }: { view: ActivityView }) {
  const zh = currentLanguage() === "zh-CN"
  const title = zh ? "操作耗时" : "Operation timings"
  const [rows, setRows] = useState<ReturnType<typeof timings>>()
  return (
    <Dialog.Root
      open={!!rows && !!view.entries.length}
      onOpenChange={(open) => setRows(open ? timings(view.matches) : undefined)}
    >
      <Dialog.Trigger
        render={
          <ToolButton
            size="icon-xs"
            actionLabel={title}
            disabled={!view.matches.length}
          />
        }
      >
        <ChartNoAxesColumnIcon />
      </Dialog.Trigger>
      <Dialog.Content className="sm:max-w-3xl">
        <Dialog.Header className="pr-6">
          <Dialog.Title>{title} (ms)</Dialog.Title>
        </Dialog.Header>
        {!rows?.length ? (
          <div className="text-sm text-muted-foreground">
            {zh ? "没有已计时的请求" : "No timed requests"}
          </div>
        ) : (
          <div className="max-h-[65svh] overflow-auto">
            <table className="w-full text-right text-xs tabular-nums [&_:is(th,td)]:px-1 sm:[&_:is(th,td)]:px-2 [&_th]:py-2">
              <thead className="sticky top-0 bg-muted">
                <tr>
                  <th className="text-left">{zh ? "操作" : "Operation"}</th>
                  <th>{zh ? "次数" : "Calls"}</th>
                  <th>{zh ? "错误" : "Errors"}</th>
                  <th>P50</th>
                  <th>P95 ↓</th>
                  <th>{zh ? "最大" : "Max"}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.key} className="border-b hover:bg-muted/60">
                    <td className="text-left">
                      <button
                        type="button"
                        className="flex w-full flex-col py-2 text-left font-mono text-brand-ink [overflow-wrap:anywhere] hover:underline"
                        onClick={() => {
                          const op = row.operation.includes(" ")
                            ? `"${row.operation}"`
                            : row.operation
                          const query = [
                            view.filter.query,
                            `op:${op}`,
                            `source:${row.source}`,
                            row.method && `method:${row.method}`,
                          ]
                            .filter(Boolean)
                            .join(" ")
                          view.changeFilter({ channel: row.channel, query })
                          setRows(undefined)
                        }}
                      >
                        <span>
                          {row.method} {row.operation}
                        </span>
                        <span className="text-muted-foreground">
                          {row.source}/{row.channel}
                        </span>
                      </button>
                    </td>
                    <td>{row.count}</td>
                    <td className={row.errors ? "text-destructive" : undefined}>
                      {row.errors}
                    </td>
                    <td>{row.p50}</td>
                    <td className="font-semibold">{row.p95}</td>
                    <td>{row.max}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Dialog.Content>
    </Dialog.Root>
  )
}
