// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FocusReturn } from "./focus-return"

let field: HTMLInputElement
let other: HTMLInputElement

beforeEach(() => {
  vi.useFakeTimers()
  document.body.innerHTML = "<input id=field><input id=other>"
  field = document.querySelector<HTMLInputElement>("#field") ?? field
  other = document.querySelector<HTMLInputElement>("#other") ?? other
})
afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ""
})

describe("handing the focus back", () => {
  it("focuses the element and tells its next focusin apart, once", () => {
    const focusReturn = new FocusReturn()

    focusReturn.to(field)

    expect(document.activeElement).toBe(field)
    expect(focusReturn.isReturning(other)).toBe(false)
    expect(focusReturn.isReturning(field)).toBe(true)
    expect(focusReturn.isReturning(field)).toBe(false)
  })

  it("takes a later focusin for the user's own once the hand-back lapses", () => {
    const focusReturn = new FocusReturn()

    focusReturn.to(field)
    vi.advanceTimersByTime(250)

    expect(focusReturn.isReturning(field)).toBe(false)
  })
})
