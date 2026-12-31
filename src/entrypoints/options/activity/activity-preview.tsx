import { CopyIcon, DownloadIcon } from "lucide-react"
import { useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import * as Dialog from "@/components/ui/dialog"
import { currentLanguage } from "@/lib/i18n"
import { JsonCode } from "../json-code"
import { Segmented } from "../parts"
import { downloadActivity } from "./activity-download"
import { activityLabels } from "./activity-labels"
import { ActivityPager, PAGE_SIZE } from "./activity-pager"
import { type prepareReport, reportText } from "./activity-report"

type Report = ReturnType<typeof prepareReport>
type Copy = (value: string) => Promise<void>

export function ActivityPreview(props: {
  report: Report | undefined
  onClose: () => void
  copy: Copy
}) {
  const text = activityLabels()
  return (
    <Dialog.Root
      open={!!props.report}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <Dialog.Content className="max-h-[calc(100svh-2rem)] grid-rows-[auto_auto_minmax(0,1fr)_auto] overflow-y-auto sm:max-w-3xl">
        <Dialog.Header className="pr-6">
          <Dialog.Title>{text.report}</Dialog.Title>
          <Dialog.Description>{text.review}</Dialog.Description>
        </Dialog.Header>
        {props.report && (
          <ReportContents report={props.report} copy={props.copy} />
        )}
      </Dialog.Content>
    </Dialog.Root>
  )
}

// Unmounting this view resets pagination and format for the next snapshot.
function ReportContents({ report, copy }: { report: Report; copy: Copy }) {
  const [format, setFormat] = useState<"json" | "text">("json")
  const [page, setPage] = useState(0)
  const language = currentLanguage()
  const zh = language === "zh-CN"
  const text = activityLabels()
  const total = report.entries.length
  const visible = useMemo(
    () => ({
      ...report,
      entries: report.entries.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE),
    }),
    [report, page],
  )
  const json = format === "json"
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          label={zh ? "报告格式" : "Report format"}
          value={format}
          options={
            [
              ["json", "JSON"],
              ["text", zh ? "文本" : "Text"],
            ] as const
          }
          onChange={setFormat}
        />
        {total > PAGE_SIZE ? (
          <ActivityPager page={page} total={total} onChange={setPage} />
        ) : (
          <span className="text-xs text-muted-foreground tabular-nums">
            {total ? `1–${total} / ${total}` : "0 / 0"}
          </span>
        )}
      </div>
      <pre
        key={`${page}-${format}`}
        className="max-h-[55svh] min-h-0 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]"
      >
        {json ? <JsonCode value={visible} /> : reportText(visible, language)}
      </pre>
      <Dialog.Footer className="flex-row flex-wrap items-center justify-between sm:justify-between">
        <span className="text-xs text-muted-foreground">
          {zh
            ? "复制和下载包含全部筛选结果"
            : "Copies and downloads include all filtered entries"}
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => downloadActivity(report, format)}
          >
            <DownloadIcon />
            {json ? text.downloadJson : text.download}
          </Button>
          <Button
            onClick={() =>
              void copy(
                json
                  ? JSON.stringify(report, null, 2)
                  : reportText(report, language),
              )
            }
          >
            <CopyIcon />
            {json ? text.copy : text.copyText}
          </Button>
        </div>
      </Dialog.Footer>
    </>
  )
}
