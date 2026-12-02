import { beforeEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import type { LoginSummary } from "@/lib/providers/types"
import type { VaultView } from "./api"
import {
  forgetUsername,
  markRecent,
  recallSignIn,
  recallUsername,
  rememberUsername,
} from "./recent-usernames"

/** A ready vault listing logins given as `[id, username]`. */
function vault(id: string, ...logins: [string, string][]): VaultView {
  return {
    id,
    kind: "bitwarden",
    label: id,
    status: "ready",
    logins: logins.map(
      ([loginId, username]): LoginSummary => ({
        id: loginId,
        username,
        title: loginId,
      }),
    ),
  }
}

/** Each vault's logins in order, as `id` or `id*` when marked as just used. */
function order(vaults: VaultView[]): string[][] {
  return vaults.map((each) =>
    each.logins.map((login) => (login.recent ? `${login.id}*` : login.id)),
  )
}

describe("markRecent", () => {
  const sameName = vault(
    "bw",
    ["admin", "admin"],
    ["qnap", "cuiko"],
    ["home", "cuiko"],
    ["gitea", "cuiko"],
  )

  it("marks only the login Keyward filled, then its namesakes", () => {
    const marked = markRecent([sameName], {
      username: "cuiko",
      login: { vaultId: "bw", loginId: "home" },
    })
    expect(order(marked)).toEqual([["home*", "qnap", "gitea", "admin"]])
  })

  it("marks a typed username's login only when no other login shares it", () => {
    expect(order(markRecent([sameName], { username: "CUIKO " }))).toEqual([
      ["qnap", "home", "gitea", "admin"],
    ])
    expect(order(markRecent([sameName], { username: "admin" }))).toEqual([
      ["admin*", "qnap", "home", "gitea"],
    ])
  })

  it("puts the vault of the login used first", () => {
    const other = vault("apple", ["mine", "me"])
    const marked = markRecent([sameName, other], {
      username: "me",
      login: { vaultId: "apple", loginId: "mine" },
    })
    expect(order(marked)).toEqual([
      ["mine*"],
      ["admin", "qnap", "home", "gitea"],
    ])
  })

  it("leaves the order alone without a sign-in", () => {
    expect(markRecent([sameName], null)).toEqual([sameName])
  })
})

beforeEach(() => {
  fakeBrowser.reset()
})

describe("recent usernames", () => {
  it("keeps the usernames of two tabs that sign in at once", async () => {
    await Promise.all([
      rememberUsername(1, "example.com", "first"),
      rememberUsername(2, "example.com", "second"),
    ])
    expect(await recallUsername(1, "example.com")).toBe("first")
    expect(await recallUsername(2, "example.com")).toBe("second")
  })

  it("recalls the login Keyward filled along with its username", async () => {
    const login = { vaultId: "bw", loginId: "home" }
    await rememberUsername(1, "example.com", "cuiko", login)
    await rememberUsername(2, "example.com", "typed")
    expect(await recallSignIn(1, "example.com")).toEqual({
      username: "cuiko",
      login,
    })
    expect(await recallSignIn(2, "example.com")).toEqual({ username: "typed" })
    expect(await recallUsername(1, "example.com")).toBe("cuiko")
  })

  it("forgets a closed tab's username only", async () => {
    await rememberUsername(1, "example.com", "first")
    await rememberUsername(2, "example.com", "second")
    await forgetUsername(1)
    expect(await recallUsername(1, "example.com")).toBeNull()
    expect(await recallUsername(2, "example.com")).toBe("second")
  })
})
