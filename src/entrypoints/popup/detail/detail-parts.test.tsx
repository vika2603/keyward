// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { Announcer } from "@/components/keyward/announcer"
import { CopyButton } from "./detail-parts"

afterEach(cleanup)

describe("details view parts", () => {
  it("tells a screen reader once that a copy went through", async () => {
    render(
      <>
        <CopyButton label="Copy password" copy={async () => true} />
        <Announcer />
      </>,
    )

    fireEvent.click(screen.getByRole("button", { name: "Copy password" }))

    const region = screen.getByRole("status")
    await within(region).findByText("Copied")
    expect(screen.getByRole("button", { name: "Copy password" })).toBeTruthy()
  })
})
