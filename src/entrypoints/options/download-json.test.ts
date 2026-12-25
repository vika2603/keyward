// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import { downloadJson } from "./download-json"

afterEach(() => {
  vi.restoreAllMocks()
})

it("downloads formatted JSON and releases its URL after the click", async () => {
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:export")
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("settings.json")
      expect(this.href).toBe("blob:export")
      expect(revoke).not.toHaveBeenCalled()
    })

  downloadJson("settings.json", { language: "zh" })
  expect(click).toHaveBeenCalledOnce()
  expect(revoke).toHaveBeenCalledWith("blob:export")
  const blob = create.mock.calls[0]?.[0]
  if (!(blob instanceof Blob)) throw new Error("Expected a JSON blob")
  expect(blob.type).toBe("application/json")
  expect(await blob.text()).toBe('{\n  "language": "zh"\n}')
})

it("releases the URL when clicking the download link fails", () => {
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:failed")
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {
    throw new Error("Click failed")
  })

  expect(() => downloadJson("settings.json", {})).toThrow("Click failed")
  expect(revoke).toHaveBeenCalledWith("blob:failed")
})
