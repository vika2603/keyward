// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { InsecureHttpConfirm } from "./menu-sections"

afterEach(cleanup)

describe("insecure page confirmation", () => {
  it("keeps Fill anyway focusable and marked busy while the confirmed fill runs", () => {
    render(
      <InsecureHttpConfirm
        host="example.com"
        filling
        onCancel={() => {}}
        onConfirm={() => {}}
      />,
    )

    const fill = screen.getByRole("button", { name: "Fill anyway" })
    expect(fill.getAttribute("aria-busy")).toBe("true")
    expect(fill.hasAttribute("disabled")).toBe(false)
  })
})
