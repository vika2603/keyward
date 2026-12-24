// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"
import { HeldContent } from "./held-content"

afterEach(cleanup)

const held = (ready: boolean, text: string) => (
  <HeldContent ready={ready}>
    <button type="button">{text}</button>
  </HeldContent>
)

it("shows nothing until its first content is ready", () => {
  const { rerender } = render(held(false, "Half loaded"))
  expect(screen.queryByText("Half loaded")).toBeNull()
  rerender(held(true, "Loaded"))
  expect(screen.getByRole("button", { name: "Loaded" })).toBeTruthy()
})

it("keeps the last content in view, out of reach, while the next loads", () => {
  const { rerender } = render(held(true, "First"))
  rerender(held(false, "Half loaded"))
  expect(screen.getByText("First").closest("[inert]")).toBeTruthy()
  expect(screen.queryByText("Half loaded")).toBeNull()
  rerender(held(true, "Second"))
  expect(screen.queryByText("First")).toBeNull()
  expect(screen.getByText("Second").closest("[inert]")).toBeNull()
})
