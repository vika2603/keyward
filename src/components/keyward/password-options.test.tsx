// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { defaultGeneratorOptions } from "@/lib/generator"
import { PasswordOptionsForm } from "./password-options"

afterEach(cleanup)

describe("password options", () => {
  it("sets the length with one slider", () => {
    render(
      <PasswordOptionsForm
        options={defaultGeneratorOptions}
        onChange={() => {}}
      />,
    )

    // The thumbs stay hidden until the slider is laid out, which happy-dom does not do.
    expect(screen.getAllByRole("slider", { hidden: true })).toHaveLength(1)
  })
})
