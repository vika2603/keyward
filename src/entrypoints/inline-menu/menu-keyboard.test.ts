// @vitest-environment happy-dom
import { describe, expect, it } from "vitest"
import { nextRowIndex } from "./menu-keyboard"

describe("in-page menu keys", () => {
  it("moves down and up between the rows, and stays on the last row at the bottom", () => {
    expect(nextRowIndex("ArrowDown", 0, 3)).toBe(1)
    expect(nextRowIndex("ArrowDown", 2, 3)).toBe(2)
    expect(nextRowIndex("ArrowUp", 2, 3)).toBe(1)
  })

  it("goes back to the field on ArrowUp from the top row", () => {
    expect(nextRowIndex("ArrowUp", 0, 3)).toBe("field")
  })

  it("enters the list at its first or last row when no row has the focus", () => {
    expect(nextRowIndex("ArrowDown", -1, 3)).toBe(0)
    expect(nextRowIndex("ArrowUp", -1, 3)).toBe(2)
  })

  it("goes back to the field on ArrowUp in an empty menu and leaves ArrowDown to the page", () => {
    expect(nextRowIndex("ArrowUp", -1, 0)).toBe("field")
    expect(nextRowIndex("ArrowDown", -1, 0)).toBeNull()
  })

  it("jumps to the first or last row on Home and End only from a row", () => {
    expect(nextRowIndex("Home", 2, 3)).toBe(0)
    expect(nextRowIndex("End", 0, 3)).toBe(2)
    expect(nextRowIndex("Home", -1, 3)).toBeNull()
    expect(nextRowIndex("End", -1, 3)).toBeNull()
  })

  it("leaves other keys to the page", () => {
    expect(nextRowIndex("Enter", 0, 3)).toBeNull()
  })
})
