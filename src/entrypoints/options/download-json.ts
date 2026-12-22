import { downloadBlob } from "./download-blob"

/** Download a settings export without keeping its contents in an object URL. */
export function downloadJson(filename: string, data: object): void {
  downloadBlob(
    filename,
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  )
}
