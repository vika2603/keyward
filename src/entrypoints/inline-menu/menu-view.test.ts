import { afterEach, describe, expect, it } from "vitest"
import type { VaultView } from "@/background/api"
import { setLanguage } from "@/lib/i18n"
import { bitwardenAccount } from "@/lib/providers/test-support"
import type { LoginSummary } from "@/lib/providers/types"
import { type MenuInput, type MenuState, menuView } from "./menu-view"

function login(id: string, username: string): LoginSummary {
  return { id, username, title: "example.com", host: "example.com" }
}

function vault(
  id: string,
  logins: LoginSummary[],
  details: Partial<VaultView> = {},
): VaultView {
  return {
    ...bitwardenAccount(id, id),
    logins,
    ...details,
  }
}

function state(vaults: VaultView[], details: Partial<MenuState> = {}) {
  return { host: "example.com", kind: "login" as const, vaults, ...details }
}

function viewOf(input: Partial<MenuInput>) {
  return menuView({
    state: null,
    requested: true,
    filter: "",
    expandedLogins: false,
    fieldQuery: "",
    busyId: null,
    confirmingInsecure: false,
    hasNotice: false,
    ...input,
  })
}

const FIVE_LOGINS = ["ann", "bob", "cat", "dan", "eve"].map((name) =>
  login(name, name),
)

afterEach(() => setLanguage("en"))

describe("in-page menu view", () => {
  it("keeps automatic empty and loading states silent without hiding actions or errors", () => {
    const automatic = { requested: false }
    expect(viewOf(automatic)).toMatchObject({ hidden: true, loading: false })
    for (const kind of ["login", "code"] as const) {
      const empty = state([vault("bw", [])], { kind })
      expect(viewOf({ ...automatic, state: empty })).toMatchObject({
        hidden: true,
        status: "",
      })
      expect(viewOf({ requested: true, state: empty }).hidden).toBe(false)
    }
    for (const menu of [
      state([vault("bw", FIVE_LOGINS)]),
      state([vault("bw", [], { status: "locked" })]),
      state([vault("bw", [], { error: "Sync failed" })]),
      state([], { passkey: true }),
      state([], { suggestion: "generated" }),
      state([], { restore: { label: "", started: 1 } }),
      state([], { emailAction: "setup" }),
    ]) {
      expect(viewOf({ ...automatic, state: menu }).hidden).toBe(false)
    }
    expect(
      viewOf({ ...automatic, state: state([]), hasNotice: true }).hidden,
    ).toBe(false)
  })

  it("shows placeholder rows while the logins load, unless the field holds text", () => {
    expect(viewOf({}).loading).toBe(true)
    expect(viewOf({ fieldQuery: "an" }).loading).toBe(false)
    expect(viewOf({ fieldQuery: "an" }).hidden).toBe(true)
  })

  it("guards a login without a username but leaves pairing and empty states available", () => {
    const apple = vault("apple", [], { kind: "apple", status: "locked" })
    expect(viewOf({ state: state([apple]) }).hasGuardedActions).toBe(false)
    expect(viewOf({ state: state([]) }).hasGuardedActions).toBe(false)
    const paired = {
      ...apple,
      status: "ready" as const,
      logins: [login("router", "")],
    }
    expect(viewOf({ state: state([paired]) }).hasGuardedActions).toBe(true)
    expect(
      viewOf({ state: state([], { suggestion: "generated" }) })
        .hasGuardedActions,
    ).toBe(true)
  })

  it("offers its own filter from five logins and says when nothing matches it", () => {
    const four = viewOf({
      state: state([vault("bw", FIVE_LOGINS.slice(0, 4))]),
    })
    expect(four.showFilter).toBe(false)

    const filtered = viewOf({
      state: state([vault("bw", FIVE_LOGINS)]),
      filter: " zed ",
    })
    expect(filtered.showFilter).toBe(true)
    expect(filtered.noFilterMatches).toBe(true)
    expect(filtered.isEmpty).toBe(false)
  })

  it("lists only the usernames matching the field, and hides when none does", () => {
    const menuState = state([vault("bw", FIVE_LOGINS)])

    const matching = viewOf({ state: menuState, fieldQuery: "an" })
    expect(matching.showFilter).toBe(false)
    expect(matching.shownVaults[0]?.logins.map((each) => each.id)).toEqual([
      "ann",
      "dan",
    ])

    expect(viewOf({ state: menuState, fieldQuery: "zed" }).hidden).toBe(true)
    expect(
      viewOf({ state: menuState, fieldQuery: "zed", confirmingInsecure: true })
        .hidden,
    ).toBe(false)
  })

  it("says the site has no logins, unless a notice or a suggested password shows", () => {
    const empty = viewOf({ state: state([]) })
    expect(empty.isEmpty).toBe(true)
    expect(empty.status).toBe("No logins for example.com.")

    expect(viewOf({ state: state([]), hasNotice: true }).isEmpty).toBe(false)
    const suggested = viewOf({
      state: state([], { suggestion: "generated" }),
    })
    expect(suggested.isEmpty).toBe(false)
    expect(suggested.headed).toBe(true)
  })

  it("heads the logins with their vault only when they come from several", () => {
    const one = viewOf({ state: state([vault("bw", [login("a", "ann")])]) })
    expect(one.headed).toBe(false)

    const two = viewOf({
      state: state([
        vault("bw", [login("a", "ann")]),
        vault("work", [login("b", "bob")]),
      ]),
    })
    expect(two.headed).toBe(true)
  })

  it("counts the listed logins for a screen reader, leaving out a vault that failed to load", () => {
    const view = viewOf({
      state: state([
        vault("bw", [login("a", "ann"), login("b", "bob")]),
        vault("work", [login("c", "cat")], { error: "Sync failed" }),
      ]),
    })
    expect(view.status).toBe("2 logins for example.com.")
    expect(viewOf({ state: state([]), confirmingInsecure: true }).status).toBe(
      "",
    )
  })

  it("tells a screen reader of a suggested password, a vault to unlock and a filter without matches", () => {
    const suggested = viewOf({
      state: state([], { suggestion: "generated" }),
    })
    expect(suggested.status).toBe("Strong password suggested.")

    const locked = vault("bw", [], { status: "locked" })
    expect(viewOf({ state: state([locked]) }).status).toBe(
      "No unlocked vault has logins for example.com.",
    )
    expect(viewOf({ state: state([locked], { kind: "code" }) }).status).toBe(
      "No unlocked vault has verification codes for example.com.",
    )

    const filtered = viewOf({
      state: state([vault("bw", FIVE_LOGINS)], { suggestion: "generated" }),
      filter: "zed",
      expandedLogins: true,
    })
    expect(filtered.status).toBe("No matching logins.")
  })

  it("tells a screen reader of a suggested password shown above logins, after their count", () => {
    const signUp = {
      expandedLogins: true,
      state: state([vault("bw", [login("a", "ann"), login("b", "bob")])], {
        suggestion: "generated",
      }),
    }
    expect(viewOf(signUp).status).toBe(
      "2 logins for example.com. Strong password suggested.",
    )

    setLanguage("zh-CN")
    expect(viewOf(signUp).status).toBe(
      "example.com 有 2 条登录。已推荐强密码。",
    )
  })

  it("waits for Touch ID only for a code from a vault the system confirms, and keeps its rows active", () => {
    const passwords = vault("apple", [login("a", "ann")], {
      kind: "apple",
      confirmsWithSystem: true,
    })

    const code = viewOf({
      state: state([passwords], { kind: "code" }),
      busyId: "a",
    })
    expect(code.waitsForTouchId).toBe(true)
    expect(code.vaultRowsDisabled).toBe(false)

    const filling = viewOf({ state: state([passwords]), busyId: "a" })
    expect(filling.waitsForTouchId).toBe(false)
    expect(filling.vaultRowsDisabled).toBe(true)
  })

  it("offers the page's passkey sign-in only while the field is empty", () => {
    const menuState = state([vault("bw", [login("a", "ann")])], {
      passkey: true,
    })
    expect(viewOf({ state: menuState }).offersPasskey).toBe(true)
    expect(viewOf({ state: menuState, fieldQuery: "ann" }).offersPasskey).toBe(
      false,
    )
  })
})
