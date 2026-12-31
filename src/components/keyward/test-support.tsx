import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, vi } from "vitest"
import * as api from "@/background/api"
import { Toaster } from "../ui/toast"

// Unmount the view before the shared teardown restores timers and browser stubs.
afterEach(cleanup)

export { render, renderHook } from "@testing-library/react"

type Name = string | RegExp

export function renderWithToasts(view: ReactNode) {
  return render(<Toaster>{view}</Toaster>)
}

export const getButton = (name: Name) =>
  screen.getByRole<HTMLButtonElement>("button", { name })
export const queryButton = (name: Name) =>
  screen.queryByRole<HTMLButtonElement>("button", { name })
export const findButton = (name: Name) =>
  screen.findByRole<HTMLButtonElement>("button", { name })
export const findMenuItem = (name: Name) =>
  screen.findByRole("menuitem", { name })
export const clickButton = (name: Name) => fireEvent.click(getButton(name))

export function changeValue(input: Element, value: string) {
  return fireEvent.change(input, { target: { value } })
}

/** Replace only the request client. Other exports, such as storage keys, stay real. */
export function mockBackground(
  answer: (...args: Parameters<typeof api.callBackground>) => Promise<unknown>,
) {
  // A simulated reply may deliberately be incomplete or malformed.
  const client: { callBackground: typeof answer } = api
  beforeEach(() => {
    vi.spyOn(client, "callBackground").mockImplementation(answer)
  })
}
