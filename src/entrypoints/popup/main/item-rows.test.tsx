// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Announcer } from "@/components/keyward/announcer"
import type { VaultInfo } from "@/lib/providers/types"
import { LoginRow } from "./item-rows"

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async () => null,
}))

const PERSONAL: VaultInfo = {
  id: "bw",
  kind: "bitwarden",
  label: "Personal",
  status: "ready",
}

beforeEach(() => {
  // Site icons come from the browser's favicon cache, which a test does not have.
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No favicons"))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("popup list rows", () => {
  it("tells a screen reader that a row's copy went through", async () => {
    render(
      <>
        <LoginRow
          vault={PERSONAL}
          login={{ id: "login", username: "alice", title: "Example" }}
          density="standard"
          onOpen={() => {}}
        />
        <Announcer />
      </>,
    )

    fireEvent.click(screen.getByRole("button", { name: "Copy username" }))

    const announced = await screen.findByText("Copied")
    expect(announced.closest("[aria-live=polite]")).not.toBeNull()
  })
})
