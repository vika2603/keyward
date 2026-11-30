import { beforeEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import type { VaultInfo } from "@/lib/providers/types"
import { updateSettings } from "@/lib/settings"
import { defaultTarget, defaultTargetsForPage } from "./save-targets"

const appleVault: VaultInfo = {
  id: "apple",
  kind: "apple",
  label: "Passwords",
  status: "ready",
}

const personalVault: VaultInfo = {
  id: "bitwarden:personal",
  kind: "bitwarden",
  label: "Personal",
  status: "ready",
}

const workVault: VaultInfo = {
  id: "bitwarden:work",
  kind: "bitwarden",
  label: "Work",
  status: "ready",
}

describe("save-targets site rule routing", () => {
  beforeEach(() => {
    fakeBrowser.reset()
  })

  it("uses matching site rule saveTargets (including multi-vault and glob rules)", async () => {
    await updateSettings({
      defaultSaveTarget: personalVault.id,
      siteRules: [
        {
          id: "r-1",
          host: "*-corp.example.com",
          match: null,
          provider: "all",
          behavior: "default",
          saveTargets: [workVault.id, appleVault.id],
        },
        {
          id: "r-2",
          host: "vault-gone.example.com",
          match: null,
          provider: "all",
          behavior: "default",
          saveTargets: ["bitwarden:missing"],
        },
      ],
    })

    const targets = [appleVault, personalVault, workVault]
    expect(
      await defaultTargetsForPage(
        targets,
        new URL("https://sso-corp.example.com/login"),
      ),
    ).toEqual([workVault.id, appleVault.id])
    expect(
      await defaultTarget(
        targets,
        new URL("https://sso-corp.example.com/login"),
      ),
    ).toBe(workVault.id)

    // Falls back to global default when rule targets are unavailable or no rule matches.
    expect(
      await defaultTargetsForPage(
        targets,
        new URL("https://vault-gone.example.com/login"),
      ),
    ).toEqual([personalVault.id])
    expect(
      await defaultTargetsForPage(targets, new URL("https://other.org/")),
    ).toEqual([personalVault.id])
  })
})
