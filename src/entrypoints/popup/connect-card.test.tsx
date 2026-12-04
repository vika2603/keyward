// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { ConnectCard, LockedVaultCard } from "./connect-card"

afterEach(cleanup)

describe("connect cards", () => {
  it("name a card by its title and describe it by its hint", () => {
    render(
      <ConnectCard
        kind="apple"
        title="Set up Passwords"
        details={["Run one command in Terminal"]}
        onClick={() => {}}
      />,
    )

    expect(
      screen.getByRole("button", {
        name: "Set up Passwords",
        description: "Run one command in Terminal",
      }),
    ).toBeTruthy()
  })

  it("keep a locked account's address in its card's name", () => {
    render(
      <LockedVaultCard
        vault={{
          id: "bw",
          kind: "bitwarden",
          label: "alice@example.com",
          status: "locked",
        }}
        onClick={() => {}}
      />,
    )

    expect(
      screen.getByRole("button", {
        name: "Unlock Bitwarden alice@example.com",
      }),
    ).toBeTruthy()
  })
})
