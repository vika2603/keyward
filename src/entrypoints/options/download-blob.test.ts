// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import { downloadBlob } from "./download-blob"

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it("downloads prepared backup text unchanged and releases its URL after the requested delay", async () => {
  vi.useFakeTimers()
  const content = '{ "encrypted": "unchanged" }\n'
  const blob = new Blob([content], { type: "application/json;charset=utf-8" })
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:backup")
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("backup.json")
      expect(this.href).toBe("blob:backup")
      expect(revoke).not.toHaveBeenCalled()
    })

  downloadBlob("backup.json", blob, 1000)
  expect(create).toHaveBeenCalledWith(blob)
  expect(click).toHaveBeenCalledOnce()
  expect(await blob.text()).toBe(content)
  vi.advanceTimersByTime(999)
  expect(revoke).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(revoke).toHaveBeenCalledWith("blob:backup")
})

it("releases the URL when clicking the download link fails", () => {
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:failed")
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {
    throw new Error("Click failed")
  })

  expect(() => downloadBlob("backup.json", new Blob())).toThrow("Click failed")
  expect(revoke).toHaveBeenCalledWith("blob:failed")
})
