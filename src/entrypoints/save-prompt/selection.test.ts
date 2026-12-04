import { describe, expect, it } from "vitest"
import type { PromptState } from "@/background/api"
import type { VaultInfo } from "@/lib/providers/types"
import {
  defaultSaveIdsOf,
  initialTargetOf,
  keptChoicesOf,
  promptSelection,
  toggleId,
} from "./selection"

const PASSWORDS: VaultInfo = {
  id: "apple",
  kind: "apple",
  label: "Passwords",
  status: "ready",
}
const WORK: VaultInfo = {
  id: "work",
  kind: "bitwarden",
  label: "work@example.com",
  status: "ready",
}
const HOME: VaultInfo = {
  id: "home",
  kind: "bitwarden",
  label: "home@example.com",
  status: "ready",
}

function promptState(state: Partial<PromptState>): PromptState {
  return {
    mode: "save",
    username: "user",
    password: "secret",
    host: "example.com",
    targets: [],
    defaultTarget: null,
    lockedVaults: [],
    updateVault: null,
    ...state,
  }
}

describe("save prompt defaults", () => {
  it("starts with the site rule's vaults, else the default vault, else the first one", () => {
    const targets = [PASSWORDS, WORK, HOME]
    expect(
      defaultSaveIdsOf(
        promptState({
          targets,
          defaultTarget: "work",
          defaultTargets: ["apple", "home"],
        }),
      ),
    ).toEqual(["apple", "home"])
    expect(
      defaultSaveIdsOf(promptState({ targets, defaultTarget: "work" })),
    ).toEqual(["work"])
    expect(defaultSaveIdsOf(promptState({ targets }))).toEqual(["apple"])
    expect(defaultSaveIdsOf(promptState({}))).toEqual([])
  })

  it("starts a locked prompt on the first locked vault", () => {
    expect(
      initialTargetOf(
        promptState({
          mode: "locked",
          defaultTarget: "apple",
          lockedVaults: [HOME, WORK],
        }),
      ),
    ).toBe("home")
    expect(
      initialTargetOf(promptState({ mode: "save", defaultTarget: "apple" })),
    ).toBe("apple")
  })

  it("checks and unchecks a vault", () => {
    expect(toggleId(["apple"], "work")).toEqual(["apple", "work"])
    expect(toggleId(["apple", "work"], "apple")).toEqual(["work"])
  })
})

describe("save prompt selection", () => {
  it("saves to every checked vault when several can take the login", () => {
    const state = promptState({ targets: [PASSWORDS, WORK, HOME] })
    const selection = promptSelection(state, "apple", ["apple", "work"], [])
    expect(selection.multiSave).toBe(true)
    expect(selection.chosenIds).toEqual(["apple", "work"])
    expect(selection.confirmsWithSystem).toBe(true)
    expect(selection.namesLogin).toBe(true)
    expect(selection.folderVaultId).toBe("work")
    expect(selection.hasSelection).toBe(true)
  })

  it("offers folders only while exactly one Bitwarden vault is chosen", () => {
    const state = promptState({ targets: [PASSWORDS, WORK, HOME] })
    const both = promptSelection(state, null, ["work", "home"], [])
    expect(both.namesLogin).toBe(true)
    expect(both.folderVaultId).toBeNull()
    const passwordsOnly = promptSelection(state, null, ["apple"], [])
    expect(passwordsOnly.namesLogin).toBe(false)
    expect(passwordsOnly.folderVaultId).toBeNull()
  })

  it("cannot be confirmed with every vault unchecked", () => {
    const state = promptState({ targets: [PASSWORDS, WORK] })
    const selection = promptSelection(state, "apple", [], [])
    expect(selection.chosenIds).toEqual([])
    expect(selection.hasSelection).toBe(false)
  })

  it("saves to the picked vault when only one can take the login", () => {
    const state = promptState({ targets: [WORK], defaultTarget: "work" })
    const selection = promptSelection(state, "work", [], [])
    expect(selection.multiSave).toBe(false)
    expect(selection.chosenIds).toEqual(["work"])
    expect(selection.folderVaultId).toBe("work")
  })

  it("asks for a master password only for a locked Bitwarden vault", () => {
    const state = promptState({
      mode: "locked",
      lockedVaults: [PASSWORDS, WORK],
    })
    const bitwarden = promptSelection(state, "work", [], [])
    expect(bitwarden.vaultChoices).toEqual([PASSWORDS, WORK])
    expect(bitwarden.lockedBitwardenId).toBe("work")
    expect(bitwarden.confirmsWithSystem).toBe(false)
    expect(bitwarden.namesLogin).toBe(false)
    expect(bitwarden.hasSelection).toBe(true)
    const passwords = promptSelection(state, "apple", [], [])
    expect(passwords.lockedBitwardenId).toBeNull()
    expect(passwords.confirmsWithSystem).toBe(true)
    expect(promptSelection(state, null, [], []).hasSelection).toBe(false)
  })

  it("updates the checked vaults among those holding the login", () => {
    const state = promptState({
      mode: "update",
      updateVault: WORK,
      updateVaults: [PASSWORDS, WORK],
    })
    const selection = promptSelection(state, null, [], ["work"])
    expect(selection.updateVaults).toEqual([PASSWORDS, WORK])
    expect(selection.selectedUpdateVaults).toEqual([WORK])
    expect(selection.chosenIds).toEqual(["work"])
    expect(selection.confirmsWithSystem).toBe(false)
    expect(selection.hasSelection).toBe(true)
    expect(promptSelection(state, null, [], []).hasSelection).toBe(false)
  })

  it("updates the one vault an older background names", () => {
    const state = promptState({ mode: "update", updateVault: PASSWORDS })
    const selection = promptSelection(state, null, [], ["apple"])
    expect(selection.updateVaults).toEqual([PASSWORDS])
    expect(selection.confirmsWithSystem).toBe(true)
  })

  it("follows the background on which vaults keep a name and folder and which the system confirms for", () => {
    const confirming: VaultInfo = { ...WORK, confirmsWithSystem: true }
    const plain: VaultInfo = { ...HOME, confirmsWithSystem: false }
    const state = promptState({
      targets: [confirming, plain],
      detailTargetIds: ["home"],
    })
    const selection = promptSelection(state, null, ["work", "home"], [])
    expect(selection.confirmsWithSystem).toBe(true)
    expect(selection.namesLogin).toBe(true)
    expect(selection.folderVaultId).toBe("home")
    const confirmingOnly = promptSelection(state, null, ["work"], [])
    expect(confirmingOnly.namesLogin).toBe(false)
    expect(confirmingOnly.folderVaultId).toBeNull()
  })
})

describe("keptChoicesOf", () => {
  it("keeps the vaults still offered as the user left them, and the defaults in place of those gone", () => {
    // Passwords saved the login; the home vault failed and the work vault was left unchecked.
    const next = promptState({
      targets: [WORK, HOME],
      defaultTarget: "work",
      defaultTargets: ["work", "home"],
    })
    const chosen = {
      target: "apple",
      saveIds: ["apple", "home"],
      updateIds: [],
    }
    expect(keptChoicesOf(next, chosen)).toEqual({
      target: "work",
      saveIds: ["home"],
      updateIds: [],
    })
  })

  it("starts on the state's defaults when nothing was chosen", () => {
    const next = promptState({
      mode: "update",
      updateVault: WORK,
      updateVaults: [PASSWORDS, WORK],
    })
    const none = { target: null, saveIds: [], updateIds: [] }
    expect(keptChoicesOf(next, none).updateIds).toEqual(["apple", "work"])
  })
})
