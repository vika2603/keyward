// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react"
import { createRef } from "react"
import { afterEach, describe, expect, it } from "vitest"
import type { VaultView } from "@/background/api"
import { setLanguage } from "@/lib/i18n"
import { VaultGroup } from "./vault-group"

const FAILED: VaultView = {
  id: "bitwarden:a",
  kind: "bitwarden",
  label: "someone@example.com",
  status: "ready",
  logins: [],
  error: "Failed to fetch",
}

function renderGroup(vault: VaultView) {
  render(
    <VaultGroup
      vault={vault}
      heading="vault"
      density="standard"
      scrollElement={createRef()}
      open
      onOpenChange={() => {}}
      lockShown={false}
      onLocked={() => {}}
      onOpen={() => {}}
      onOpenNote={() => {}}
    />,
  )
}

afterEach(() => {
  cleanup()
  setLanguage("en")
})

describe("a vault that failed to load", () => {
  it("says why in the user's language when its error code tells", () => {
    renderGroup({ ...FAILED, errorCode: "network" })
    expect(screen.getByText("Can't reach the server.")).toBeTruthy()
    expect(screen.queryByText("Couldn't load")).toBeNull()
    cleanup()

    setLanguage("zh-CN")
    renderGroup({ ...FAILED, errorCode: "network" })
    expect(screen.getByText("无法连接服务器。")).toBeTruthy()
    expect(document.body.textContent).not.toContain("Failed to fetch")
  })

  it("says only that it did not load when its error has no code that tells why", () => {
    const vaults: VaultView[] = [
      FAILED,
      { ...FAILED, errorCode: "bitwarden.auth" },
    ]
    for (const vault of vaults) {
      renderGroup(vault)
      expect(screen.getByText("Couldn't load")).toBeTruthy()
      expect(document.body.textContent).not.toContain("Failed to fetch")
      cleanup()
    }
  })
})
