import { describe, expect, it } from "vitest"
import { aliasChoices } from "./alias-methods"
import { defaultGeneratorChoices, defaultUsernameOptions } from "./generator"

const choices = {
  ...defaultGeneratorChoices,
  registrationType: "forwarded" as const,
  registrationService: "duckduckgo" as const,
  username: {
    ...defaultUsernameOptions,
    forwardingService: "simplelogin" as const,
    domain: "mail.example",
    email: "test@example.com",
  },
}
describe("email alias choices", () => {
  it("keeps sign-up preference separate from generator service", () => {
    expect(aliasChoices(choices, ["simplelogin", "duckduckgo"])).toMatchObject({
      first: "duckduckgo",
      enabled: ["simplelogin", "duckduckgo", "plusEmail", "catchAll"],
    })
  })
  it("skips hidden, missing and invalid methods and restores the preferred service", () => {
    const saved = { ...choices, username: { ...choices.username, domain: "?" } }
    expect(
      aliasChoices({ ...saved, hiddenAliases: ["duckduckgo"] }, ["duckduckgo"]),
    ).toMatchObject({ enabled: ["plusEmail"], first: "plusEmail" })
    expect(aliasChoices(saved, []).first).toBe("plusEmail")
    expect(aliasChoices(saved, ["duckduckgo"]).first).toBe("duckduckgo")
  })
  it("respects an explicit no-alias setting and older service selections", () => {
    expect(
      aliasChoices({ ...choices, registrationType: "word" }, ["duckduckgo"])
        .first,
    ).toBeUndefined()
    expect(
      aliasChoices({ ...choices, registrationService: undefined }, [
        "duckduckgo",
        "simplelogin",
      ]).first,
    ).toBe("simplelogin")
  })
})
