// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { ContentScriptContext } from "wxt/utils/content-script-context"
import { watchCodeImages } from "./code-scan"
import { stubLayout } from "./test-support"

const HOVER_MS = 200
const report = vi.fn<(candidate: unknown) => Promise<boolean>>()
let ctx: ContentScriptContext
let picture: HTMLImageElement
let elsewhere: HTMLElement

async function rest(target: Element): Promise<void> {
  target.dispatchEvent(new Event("mouseover", { bubbles: true }))
  await vi.advanceTimersByTimeAsync(HOVER_MS)
}

/** The pictures sent to be read; the other reports withdraw an earlier offer. */
const picturesSent = () =>
  report.mock.calls.filter(([candidate]) => candidate !== null).length

beforeEach(() => {
  fakeBrowser.reset()
  vi.useFakeTimers()
  stubLayout()
  report.mockReset()
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 200, 200),
  )
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillRect: () => {},
    drawImage: () => {},
  } as unknown as RenderingContext)
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
    "data:image/png;base64,AAAA",
  )
  document.body.innerHTML = `<img src="https://example.com/a.png"><p></p>`
  picture = document.querySelector("img") as HTMLImageElement
  elsewhere = document.querySelector("p") as HTMLElement
  Object.defineProperty(picture, "complete", { value: true })
  Object.defineProperty(picture, "naturalWidth", {
    value: 200,
    configurable: true,
  })
  Object.defineProperty(picture, "naturalHeight", {
    value: 200,
    configurable: true,
  })
  ctx = new ContentScriptContext("code-scan-test")
  watchCodeImages(ctx, () => true, report)
})

afterEach(() => {
  ctx.abort()
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.innerHTML = ""
})

describe("reading pictures under the pointer", () => {
  it("reads a picture without a key once, and again when it loads another", async () => {
    report.mockResolvedValue(false)
    await rest(picture)
    await rest(elsewhere)
    await rest(picture)
    expect(picturesSent()).toBe(1)

    await rest(elsewhere)
    picture.dispatchEvent(new Event("load"))
    await rest(picture)
    expect(picturesSent()).toBe(2)

    await rest(elsewhere)
    picture.src = "https://example.com/b.png"
    await rest(picture)
    expect(picturesSent()).toBe(3)
  })

  it("sends a large picture scaled down, in its own proportions", async () => {
    report.mockResolvedValue(false)
    Object.defineProperty(picture, "naturalWidth", { value: 1000 })
    Object.defineProperty(picture, "naturalHeight", { value: 900 })
    await rest(picture)
    const encode = vi.mocked(HTMLCanvasElement.prototype.toDataURL)
    const [sent] = encode.mock.contexts as HTMLCanvasElement[]
    expect([sent?.width, sent?.height]).toEqual([400, 360])
  })

  it("reads a picture again that was loaded anew while it was being read", async () => {
    let answer: (holdsKey: boolean) => void = () => {}
    report.mockResolvedValue(false)
    report.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    await rest(picture)
    picture.dispatchEvent(new Event("load"))
    answer(false)
    await rest(elsewhere)
    await rest(picture)
    expect(picturesSent()).toBe(2)
  })

  it("offers a key each time, and withdraws it once the pointer leaves", async () => {
    report.mockResolvedValue(true)
    await rest(picture)
    report.mockResolvedValue(false)
    await rest(elsewhere)
    expect(report).toHaveBeenLastCalledWith(null)
    report.mockResolvedValue(true)
    await rest(picture)
    expect(picturesSent()).toBe(2)
  })

  it("reads a picture again after a request that failed", async () => {
    report.mockRejectedValueOnce(new Error("No answer"))
    await rest(picture)
    await rest(elsewhere)
    report.mockResolvedValue(false)
    await rest(picture)
    expect(picturesSent()).toBe(2)
  })
})
