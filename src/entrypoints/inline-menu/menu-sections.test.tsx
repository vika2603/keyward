// @vitest-environment happy-dom

import { describe, expect, it } from "vitest"
import { getButton, render } from "@/components/keyward/test-support"
import { InsecureHttpConfirm } from "./menu-sections"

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

    const fill = getButton("Fill anyway")
    expect(fill.getAttribute("aria-busy")).toBe("true")
    expect(fill.hasAttribute("disabled")).toBe(false)
  })
})
