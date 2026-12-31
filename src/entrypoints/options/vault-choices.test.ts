import { describe, expect, it } from "vitest"
import { t } from "@/lib/i18n"
import {
  bitwardenAccount,
  passwordsAccount,
} from "@/lib/providers/test-support"
import { isVaultChecked, toggledVaults, vaultChoices } from "./vault-choices"

const PASSWORDS = passwordsAccount()
const PERSONAL = bitwardenAccount("bitwarden:personal", "me@example.com")
const WORK = bitwardenAccount("bitwarden:work", "me@work.example", "locked")
const ACCOUNT_IDS = [PERSONAL.id, WORK.id]

describe("site vault choices", () => {
  it("offers the Passwords vault by its own ID", () => {
    expect(vaultChoices([PASSWORDS])).toEqual([
      { id: "apple", label: "Passwords", kind: "apple" },
    ])
  })

  it("offers a single account as Bitwarden as a whole, so accounts added later are included", () => {
    expect(vaultChoices([PASSWORDS, PERSONAL])).toEqual([
      { id: "apple", label: "Passwords", kind: "apple" },
      { id: "bitwarden", label: t("common.bitwarden"), kind: "bitwarden" },
    ])
  })

  it("offers all accounts together and each account on its own when there are several", () => {
    expect(vaultChoices([PERSONAL, WORK])).toEqual([
      {
        id: "bitwarden",
        label: t("options.sites.value.allBitwarden"),
        kind: "bitwarden",
      },
      { id: PERSONAL.id, label: PERSONAL.label, kind: "bitwarden" },
      { id: WORK.id, label: WORK.label, kind: "bitwarden" },
    ])
  })

  it("replaces an account checked on its own when Bitwarden as a whole is checked", () => {
    expect(
      toggledVaults(["apple", PERSONAL.id], ACCOUNT_IDS, "bitwarden", true),
    ).toEqual(["apple", "bitwarden"])
  })

  it("keeps the other accounts one by one when one is unchecked under Bitwarden as a whole", () => {
    const ids = ["apple", "bitwarden"]
    expect(isVaultChecked(ids, ACCOUNT_IDS, PERSONAL.id)).toBe(true)
    expect(toggledVaults(ids, ACCOUNT_IDS, PERSONAL.id, false)).toEqual([
      "apple",
      WORK.id,
    ])
  })

  it("keeps all accounts if a pending check is already covered by Bitwarden", () => {
    const ids = ["apple", "bitwarden"]
    expect(toggledVaults(ids, ACCOUNT_IDS, WORK.id, true)).toEqual(ids)
  })

  it("leaves no limit once the last choice is unchecked", () => {
    expect(toggledVaults([WORK.id], ACCOUNT_IDS, WORK.id, false)).toEqual([])
  })
})
