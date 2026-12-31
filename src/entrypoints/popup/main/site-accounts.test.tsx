// @vitest-environment happy-dom

import { cleanup, fireEvent, screen } from "@testing-library/react"
import { expect, it } from "vitest"
import type { VaultView } from "@/background/api"
import {
  findButton,
  getButton,
  render,
} from "@/components/keyward/test-support"
import { background } from "../test-support"
import { SiteAccounts } from "./site-accounts"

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
  background.answer = (type) => (type === "popup.compareSite" ? "same" : null)
  render(
    <SiteAccounts
      views={views}
      host="example.test"
      render={(view) => <p key={view.id}>{`Vault ${view.id}`}</p>}
    />,
  )
  fireEvent.click(getButton("Compare passwords"))
  await findButton("Identical · Show all")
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
