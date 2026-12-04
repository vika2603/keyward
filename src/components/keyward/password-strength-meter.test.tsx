// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"
import { PasswordStrengthMeter } from "./password-strength-meter"

afterEach(cleanup)

it("holds its row while the scorer loads, then shows the password's level in it", async () => {
  render(<PasswordStrengthMeter password="password123" />)

  const meter = screen.getByTestId("password-strength-meter")
  expect(meter.dataset.level).toBeUndefined()
  expect(meter.textContent?.trim()).toBe("")

  await waitFor(() => expect(meter.dataset.level).toBe("weak"))
  expect(screen.getByTestId("password-strength-meter")).toBe(meter)
  expect(meter.textContent).toBe("Weak")
})
