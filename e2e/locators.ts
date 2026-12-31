import type { Frame, FrameLocator, Locator, Page } from "playwright-core"
import { expect } from "vitest"

type Scope = Page | Frame | FrameLocator | Locator
type Role = Parameters<Page["getByRole"]>[0]

/** Use the whole accessible name for strings so "Save" cannot select "Save a copy". */
export function named(scope: Scope, role: Role, name: string | RegExp) {
  return scope.getByRole(role, { name, exact: true })
}

export function buttonNamed(scope: Scope, name: string | RegExp) {
  return named(scope, "button", name)
}

export function exactText(scope: Scope, text: string) {
  return scope.getByText(text, { exact: true })
}

/** Poll the live element, including after the page replaces it. */
export function expectInput(field: Locator, value: string, timeout?: number) {
  return expect.poll(() => field.inputValue(), { timeout }).toBe(value)
}

export function expectCount(rows: Locator, count: number, timeout?: number) {
  return expect.poll(() => rows.count(), { timeout }).toBe(count)
}

/** Parse a JSON response rendered in a protocol log entry. */
export async function jsonText<T = unknown>(locator: Locator): Promise<T> {
  return JSON.parse((await locator.textContent()) ?? "null")
}

export function expectFocus(target: Locator, timeout?: number) {
  return expect
    .poll(
      () => target.evaluate((element) => element === document.activeElement),
      { timeout },
    )
    .toBe(true)
}

/** Allows a partial accessible name. Use named() when a shorter label could be ambiguous. */
export function byRole(scope: Scope, role: Role, name: string | RegExp) {
  return scope.getByRole(role, { name })
}

/** Menu rows can have an accessible name that differs from the visible account text. */
export function roleWithText(
  scope: Scope,
  role: Role,
  hasText: string | RegExp,
) {
  return scope.getByRole(role).filter({ hasText })
}
