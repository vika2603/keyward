import { describe, expect, it } from "vitest"
import { passwordIn } from "./listing"

describe("passwordIn", () => {
  const entry = (USR: string, PWD?: string) => ({
    USR,
    sites: ["github.com"],
    ...(PWD === undefined ? {} : { PWD }),
  })

  it("reads the password of the login asked for", () => {
    const reply = { STATUS: 0, Entries: [entry("other"), entry("me", "pw")] }
    expect(passwordIn(reply, "me", "github.com")).toBe("pw")
  })

  it("matches an unnamed login by its own host even when the reply includes the port", () => {
    const reply = {
      STATUS: 0,
      Entries: [
        { USR: "admin", PWD: "other", sites: ["nas.example.com"] },
        { PWD: "selected", sites: ["nas.example.com:8443"] },
      ],
    }
    expect(passwordIn(reply, "", "nas.example.com")).toBe("selected")
  })

  it("does not take another unnamed login from a parent, child or sibling host", () => {
    const Entries = [
      "example.com",
      "ha.nas.example.com",
      "app.example.com",
    ].map((site) => ({ USR: "", PWD: "other", sites: [site] }))
    expect(passwordIn({ Entries }, "", "nas.example.com")).toBeUndefined()
    Entries.push({ USR: "", PWD: "selected", sites: ["nas.example.com"] })
    expect(passwordIn({ Entries }, "", "nas.example.com")).toBe("selected")
  })

  it("does not guess which unnamed login to use when only the port differs", () => {
    const Entries = ["nas.example.com:8443", "nas.example.com:5001"].map(
      (site) => ({ USR: "", PWD: `password of ${site}`, sites: [site] }),
    )
    expect(passwordIn({ Entries }, "", "nas.example.com")).toBeUndefined()
  })

  it("takes the login listed under the site before one that is saved for it too", () => {
    const own = { USR: "me", PWD: "own", sites: ["vault.example.com"] }
    const shared = {
      USR: "me",
      PWD: "shared",
      sites: ["example.org", "vault.example.com"],
    }
    for (const Entries of [
      [own, shared],
      [shared, own],
    ]) {
      expect(passwordIn({ Entries }, "me", "vault.example.com")).toBe("own")
      expect(passwordIn({ Entries }, "me", "example.org")).toBe("shared")
    }
    expect(passwordIn({ Entries: [shared] }, "me", "vault.example.com")).toBe(
      "shared",
    )
  })

  it("reads a login saved twice when the two do not disagree on the password", () => {
    const again = (...passwords: string[]) => ({
      Entries: passwords.map((password) => entry("me", password)),
    })
    expect(passwordIn(again("pw", "pw"), "me", "github.com")).toBe("pw")
    expect(passwordIn(again("", "pw"), "me", "github.com")).toBe("pw")
    expect(passwordIn(again("old", "pw"), "me", "github.com")).toBeUndefined()
  })

  it("checks the returned URL when an unnamed entry has no sites list", () => {
    const reply = {
      Entry_0: { PWD: "selected", URL: "https://NAS.example.com:8443/login" },
    }
    expect(passwordIn(reply, "", "nas.example.com")).toBe("selected")
  })

  it("requires a verified site and an empty username for an unnamed login", () => {
    for (const candidate of [
      { USR: "admin", sites: ["nas.example.com"] },
      { USR: "" },
      { sites: ["nas.example.com:bad"] },
      { sites: ["https://nas.example.com@other.example.com"] },
      { sites: ["other.example.com"], URL: "nas.example.com" },
    ]) {
      const reply = { Entries: [{ ...candidate, PWD: "other" }] }
      expect(passwordIn(reply, "", "nas.example.com")).toBeUndefined()
    }
  })

  it("reports no password when the helper holds none for the login", () => {
    expect(
      passwordIn({ STATUS: 0, Entries: [entry("me")] }, "me", "github.com"),
    ).toBeNull()
    expect(
      passwordIn({ STATUS: 0, Entries: [entry("me", "")] }, "me", "github.com"),
    ).toBeNull()
    expect(passwordIn({ STATUS: 3 }, "me", "github.com")).toBeNull()
  })

  it("does not judge the login from an answer about other logins", () => {
    const reply = { STATUS: 0, Entries: [entry("other", "pw")] }
    expect(passwordIn(reply, "me", "github.com")).toBeUndefined()
  })
})
