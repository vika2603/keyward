import { notifyError } from "@/components/keyward/notify"
import { currentLanguage } from "@/lib/i18n"
import { downloadFile, downloadJson } from "../download-file"
import { type prepareReport, reportText } from "./activity-report"

/** Only accept a sharing snapshot, never the local journal or the visible page. */
export function downloadActivity(
  report: ReturnType<typeof prepareReport>,
  format: "text" | "json",
) {
  const timestamp = new Date().toISOString().replaceAll(":", "-")
  const name = `keyward-${report.version}-${timestamp}`
  try {
    if (format === "json") return downloadJson(`${name}.json`, report)
    const content = reportText(report, currentLanguage())
    downloadFile(
      `${name}.log`,
      new Blob([content], { type: "text/plain;charset=utf-8" }),
    )
  } catch (error) {
    notifyError(error)
  }
}
