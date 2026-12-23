// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useRef } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useClickGuard } from "./overlay-frame"

/** Reports the frame's visibility as IntersectionObserver v2 does, when the test says so. */
class FakeIntersectionObserver {
  static current: FakeIntersectionObserver | null = null
  constructor(private readonly callback: IntersectionObserverCallback) {
    FakeIntersectionObserver.current = this
  }
  observe() {}
  disconnect() {}
  report(isVisible: boolean) {
    this.callback(
      [{ isVisible } as unknown as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    )
  }
}

function reportVisible(isVisible: boolean) {
  act(() => FakeIntersectionObserver.current?.report(isVisible))
}

/** The content script's message for a frame the page moved. */
function reportMoved() {
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { keywardOverlayMoved: 1 },
        source: window,
      }),
    )
  })
}

const action = vi.fn()
const refused = vi.fn()
const visibility = vi.fn()

function Frame({ settleMs }: { settleMs?: number }) {
  const card = useRef<HTMLDivElement>(null)
  const guardClick = useClickGuard(card, true, visibility, settleMs)
  return (
    <div ref={card}>
      <button type="button" onClick={() => guardClick(action, refused)}>
        Fill
      </button>
      <button type="button">Other</button>
    </div>
  )
}

function PromptFrame() {
  const card = useRef<HTMLFormElement>(null)
  const guardClick = useClickGuard(card, true)
  return (
    <form
      ref={card}
      onSubmit={(event) => {
        event.preventDefault()
        guardClick(action, refused)
      }}
    >
      <input aria-label="Username" />
      <button type="submit">Save</button>
    </form>
  )
}

/** Presses Enter on the row: the browser clicks the focused button with a detail of 0. */
function pressEnter(button: HTMLElement) {
  button.focus()
  fireEvent.click(button, { detail: 0 })
}

function clickWithPointer(button: HTMLElement) {
  fireEvent.click(button, { detail: 1 })
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "performance"],
  })
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
  render(<Frame />)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  action.mockReset()
  refused.mockReset()
  visibility.mockReset()
})

const fillButton = () => screen.getByRole("button", { name: "Fill" })

describe("click guard", () => {
  it("settles after the shorter time a caller asks for, and starts over when moved", () => {
    cleanup()
    render(<Frame settleMs={250} />)
    reportVisible(true)
    advance(249)
    clickWithPointer(fillButton())
    expect(refused).toHaveBeenCalledTimes(1)
    reportMoved()
    advance(249)
    clickWithPointer(fillButton())
    expect(action).not.toHaveBeenCalled()
    advance(1)
    clickWithPointer(fillButton())
    expect(action).toHaveBeenCalledTimes(1)
  })

  it("offers pointer actions only after uninterrupted visibility and stillness", () => {
    reportVisible(true)
    expect(visibility).toHaveBeenLastCalledWith("settling")
    advance(400)
    reportMoved()
    advance(499)
    expect(visibility).not.toHaveBeenCalledWith("settled")
    advance(1)
    expect(visibility).toHaveBeenLastCalledWith("settled")
    reportVisible(false)
    expect(visibility).toHaveBeenLastCalledWith("hidden")
    reportVisible(true)
    advance(250)
    reportVisible(false)
    advance(500)
    expect(visibility).toHaveBeenLastCalledWith("hidden")
    reportVisible(true)
    advance(500)
    expect(visibility).toHaveBeenLastCalledWith("settled")
    clickWithPointer(fillButton())
    expect(action).toHaveBeenCalledTimes(1)
    reportMoved()
    expect(visibility).toHaveBeenLastCalledWith("settling")
    cleanup()
    advance(500)
    expect(visibility).toHaveBeenLastCalledWith("hidden")
  })

  it("runs a key press on a visible frame once the frame has settled", () => {
    reportVisible(true)
    advance(200)
    pressEnter(fillButton())
    expect(action).not.toHaveBeenCalled()
    advance(299)
    expect(action).not.toHaveBeenCalled()
    advance(1)
    expect(action).toHaveBeenCalledTimes(1)
    expect(refused).not.toHaveBeenCalled()
  })

  it("turns away a key press while the frame is not seen as visible", () => {
    pressEnter(fillButton())
    reportVisible(true)
    advance(1000)
    expect(refused).toHaveBeenCalledTimes(1)
    expect(action).not.toHaveBeenCalled()
  })

  it("drops a waiting key press when the page moves the frame", () => {
    reportVisible(true)
    advance(200)
    pressEnter(fillButton())
    advance(100)
    reportMoved()
    expect(refused).toHaveBeenCalledTimes(1)
    advance(1000)
    expect(action).not.toHaveBeenCalled()
  })

  it("drops a waiting key press when the page covers the frame", () => {
    reportVisible(true)
    advance(200)
    pressEnter(fillButton())
    reportVisible(false)
    expect(refused).toHaveBeenCalledTimes(1)
    advance(1000)
    expect(action).not.toHaveBeenCalled()
  })

  it("drops a waiting key press without a word when the focus leaves the row", () => {
    reportVisible(true)
    advance(200)
    pressEnter(fillButton())
    screen.getByRole("button", { name: "Other" }).focus()
    advance(1000)
    expect(action).not.toHaveBeenCalled()
    expect(refused).not.toHaveBeenCalled()
  })

  it("waits with a form submitted from the keyboard, as the save prompt is", () => {
    cleanup()
    render(<PromptFrame />)
    reportVisible(true)
    advance(200)
    // Enter in a field submits the form by clicking its submit button with a detail of 0.
    const field = screen.getByRole("textbox")
    field.focus()
    fireEvent.click(screen.getByRole("button", { name: "Save" }), { detail: 0 })
    expect(refused).not.toHaveBeenCalled()
    advance(300)
    expect(action).toHaveBeenCalledTimes(1)
  })

  it("turns away a pointer click until the frame has settled, without waiting", () => {
    reportVisible(true)
    advance(200)
    clickWithPointer(fillButton())
    expect(refused).toHaveBeenCalledTimes(1)
    advance(1000)
    expect(action).not.toHaveBeenCalled()

    clickWithPointer(fillButton())
    expect(action).toHaveBeenCalledTimes(1)
  })
})
