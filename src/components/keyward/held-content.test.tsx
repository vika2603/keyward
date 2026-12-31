// @vitest-environment happy-dom

import { screen } from "@testing-library/react"
import { expect, it } from "vitest"
import { getButton, render } from "@/components/keyward/test-support"
import { HeldContent } from "./held-content"

const held = (ready: boolean, text: string, scope = "work") => (
  <HeldContent ready={ready} scope={scope}>
    <button type="button">{text}</button>
  </HeldContent>
)

it("shows nothing until its first content is ready", () => {
  const { rerender } = render(held(false, "Half loaded"))
  expect(screen.queryByText("Half loaded")).toBeNull()
  rerender(held(true, "Loaded"))
  expect(getButton("Loaded")).toBeTruthy()
})

it("keeps the last content in view, out of reach, while the next loads", () => {
  const { rerender } = render(held(true, "First"))
  rerender(held(false, "Half loaded"))
  expect(screen.getByText("First").closest("[inert]")).toBeTruthy()
  expect(screen.queryByText("Half loaded")).toBeNull()
  rerender(held(true, "Second"))
  expect(screen.queryByText("First")).toBeNull()
  expect(screen.getByText("Second").closest("[inert]")).toBeNull()
  rerender(held(false, "Loading", "personal"))
  expect(screen.queryByText("Second")).toBeNull()
})
