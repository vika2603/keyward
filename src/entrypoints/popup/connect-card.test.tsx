// @vitest-environment happy-dom

import { screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { getButton, render } from "@/components/keyward/test-support"
import { bitwardenAccount } from "@/lib/providers/test-support"
import { ConnectCard, LockedVaultCard } from "./connect-card"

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
        vault={bitwardenAccount("bw", "alice@example.com", "locked")}
        onClick={() => {}}
      />,
    )

    expect(getButton("Unlock Bitwarden alice@example.com")).toBeTruthy()
  })
})
