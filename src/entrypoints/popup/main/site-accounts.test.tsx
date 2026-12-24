// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { VaultView } from "@/background/api"
import { SiteAccounts } from "./site-accounts"

vi.mock("@/background/api", () => ({
  callBackground: async () => "same",
}))

afterEach(cleanup)

function vault(kind: "apple" | "bitwarden", pinned: boolean): VaultView {
  return {
    id: kind,
    kind,
    label: kind,
    status: "ready",
    logins: [{ id: "login", username: "alex", title: "Portal", pinned }],
  }
}

async function shownAfterComparing(views: readonly VaultView[]) {
  render(
    <SiteAccounts
      views={views}
      host="example.test"
      render={(view) => <p key={view.id}>{`Vault ${view.id}`}</p>}
    />,
  )
  fireEvent.click(screen.getByRole("button", { name: "Compare passwords" }))
  await screen.findByRole("button", { name: "Identical · Show all" })
  return screen.getAllByText(/^Vault /).map((shown) => shown.textContent)
}

it("keeps the pinned one of the identical logins, and the first one without a pin", async () => {
  expect(
    await shownAfterComparing([
      vault("apple", false),
      vault("bitwarden", true),
    ]),
  ).toEqual(["Vault bitwarden"])
  cleanup()
  expect(
    await shownAfterComparing([
      vault("apple", false),
      vault("bitwarden", false),
    ]),
  ).toEqual(["Vault apple"])
})
