import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { bitwardenAccount } from "@/lib/providers/test-support"
import type { LoginSummary } from "@/lib/providers/types"
import type { VaultView } from "./api"
import {
  forgetUsername,
  markRecent,
  recallSignIn,
  rememberUsername,
} from "./recent-usernames"

/** A ready vault listing logins given as `[id, username]`. */
function vault(id: string, ...logins: [string, string][]): VaultView {
  return {
    ...bitwardenAccount(id, id),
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
    ["qnap", "test-user"],
    ["home", "test-user"],
    ["gitea", "test-user"],
  )

  it("gives the current step priority over another vault's last fill without losing history", () => {
    const previous = vault("one", ["old", "alex"])
    previous.logins = previous.logins.map((login) => ({
      ...login,
      lastUsed: true,
    }))
    const steps = markRecent([previous, vault("two", ["new", "alex"])], {
      username: "alex",
      login: { vaultId: "two", loginId: "new" },
    })
    expect(
      steps.flatMap((v) =>
        v.logins.filter((l) => l.recent || l.lastUsed).map((l) => l.id),
      ),
    ).toEqual(["new"])
    expect(previous.logins[0]?.lastUsed).toBe(true)
  })

  it("marks only the login Keyward filled, then its namesakes", () => {
    const marked = markRecent([sameName], {
      username: "test-user",
      login: { vaultId: "bw", loginId: "home" },
    })
    expect(order(marked)).toEqual([["home*", "qnap", "gitea", "admin"]])
  })

  it("marks a typed username's login only when no other login shares it", () => {
    expect(order(markRecent([sameName], { username: "TEST-USER " }))).toEqual([
      ["qnap", "home", "gitea", "admin"],
    ])
    expect(order(markRecent([sameName], { username: "admin" }))).toEqual([
      ["admin*", "qnap", "home", "gitea"],
    ])
  })

  it("keeps the vaults in place whichever holds the login used", () => {
    const other = vault("apple", ["mine", "me"])
    const marked = markRecent([sameName, other], {
      username: "me",
      login: { vaultId: "apple", loginId: "mine" },
    })
    expect(order(marked)).toEqual([
      ["admin", "qnap", "home", "gitea"],
      ["mine*"],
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
    expect(await recallSignIn(1, "example.com")).toMatchObject({
      username: "first",
    })
    expect(await recallSignIn(2, "example.com")).toMatchObject({
      username: "second",
    })
  })

  it("recalls the login Keyward filled along with its username", async () => {
    const login = { vaultId: "bw", loginId: "home" }
    await rememberUsername(1, "example.com", "test-user", login)
    await rememberUsername(2, "example.com", "typed")
    expect(await recallSignIn(1, "example.com")).toEqual({
      username: "test-user",
      login,
    })
    expect(await recallSignIn(2, "example.com")).toEqual({ username: "typed" })
  })

  it("keeps the exact selection when the site formats the phone number on submit", async () => {
    const username = "+12025550123"
    const login = { vaultId: "apple", loginId: "work" }
    const choices = vault("apple", ["personal", username], ["work", username])
    await rememberUsername(1, "example.com", username, login)
    await rememberUsername(1, "example.com", "+1 (202) 555-0123")
    const recent = await recallSignIn(1, "example.com")
    expect(recent).toEqual({ username, login })
    expect(order(markRecent([choices], recent))).toEqual([
      ["work*", "personal"],
    ])
  })

  it("keeps a selected namesake through submission, but lets a new selection replace it", async () => {
    const first = { vaultId: "apple", loginId: "first" }
    const second = { vaultId: "bw", loginId: "second" }
    await rememberUsername(1, "example.com", "shared", first)
    await rememberUsername(1, "example.com", "shared")
    expect((await recallSignIn(1, "example.com"))?.login).toEqual(first)
    await rememberUsername(1, "example.com", "shared", second)
    expect((await recallSignIn(1, "example.com"))?.login).toEqual(second)
  })

  it.each([
    ["+12025550123", "+1 202 555 0124"],
    ["+12025550123", "2025550123"],
    ["team-1", "team1"],
    ["123-456-789", "123456789"],
  ])("drops the selection when %s changes to %s", async (filled, submitted) => {
    await rememberUsername(1, "example.com", filled, {
      vaultId: "apple",
      loginId: "first",
    })
    await rememberUsername(1, "example.com", submitted)
    expect(await recallSignIn(1, "example.com")).toEqual({
      username: submitted,
    })
  })

  it("does not carry a selection across tabs, sites or the original five minutes", async () => {
    vi.useFakeTimers()
    try {
      const login = { vaultId: "apple", loginId: "first" }
      await rememberUsername(1, "example.com", "same", login)
      await rememberUsername(2, "example.com", "same")
      expect(await recallSignIn(2, "example.com")).toEqual({ username: "same" })
      await rememberUsername(2, "example.com", "same", login)
      await rememberUsername(2, "example.net", "same")
      expect(await recallSignIn(2, "example.net")).toEqual({ username: "same" })
      vi.advanceTimersByTime(4 * 60_000)
      await rememberUsername(1, "example.com", "same")
      vi.advanceTimersByTime(60_001)
      expect(await recallSignIn(1, "example.com")).toBeNull()
      await rememberUsername(1, "example.com", "same")
      expect(await recallSignIn(1, "example.com")).toEqual({ username: "same" })
    } finally {
      vi.useRealTimers()
    }
  })

  it("forgets a closed tab's username only", async () => {
    await rememberUsername(1, "example.com", "first")
    await rememberUsername(2, "example.com", "second")
    await forgetUsername(1)
    expect(await recallSignIn(1, "example.com")).toBeNull()
    expect(await recallSignIn(2, "example.com")).toMatchObject({
      username: "second",
    })
  })
})
