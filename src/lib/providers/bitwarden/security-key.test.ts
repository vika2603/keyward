import { describe, expect, it } from "vitest"
import { securityKeyRequestOf, securityKeyTokenOf } from "./security-key"

const webVault = "https://vault.example.com"

describe("securityKeyRequestOf", () => {
  it("asks for the account's registered keys, with the U2F app ID the server names", () => {
    const request = securityKeyRequestOf(
      {
        challenge: "challenge",
        timeout: 60000,
        rpId: "vault.example.com",
        allowCredentials: [
          { type: "public-key", id: "first", transports: ["usb"] },
          { type: "public-key", id: "second" },
        ],
        userVerification: "discouraged",
        extensions: { appid: "https://vault.example.com/app-id.json" },
      },
      webVault,
    )
    expect(request).toEqual({
      challenge: "challenge",
      rpId: "vault.example.com",
      timeout: 60000,
      userVerification: "discouraged",
      allowCredentials: ["first", "second"],
      appid: "https://vault.example.com/app-id.json",
    })
  })

  it("leaves out an app ID that is not https", () => {
    const request = securityKeyRequestOf(
      {
        challenge: "challenge",
        rpId: "localhost",
        allowCredentials: [],
        extensions: { appid: "http://localhost:8000/app-id.json" },
      },
      "http://localhost:8000",
    )
    expect(request.appid).toBeUndefined()
  })

  it("refuses a relying party other than the web vault's site", () => {
    expect(() =>
      securityKeyRequestOf(
        { challenge: "challenge", rpId: "example.org", allowCredentials: [] },
        webVault,
      ),
    ).toThrow(/another site/)
  })
})

describe("securityKeyTokenOf", () => {
  const assertion = {
    id: "credential",
    rawId: "credential",
    authenticatorData: "authenticator-data",
    clientDataJSON: "client-data",
    signature: "signature",
    userHandle: "user-handle",
  }

  it("spells the client data as the servers read it and always lists extensions", () => {
    expect(JSON.parse(securityKeyTokenOf(assertion, null))).toEqual({
      id: "credential",
      rawId: "credential",
      type: "public-key",
      extensions: {},
      response: {
        authenticatorData: "authenticator-data",
        clientDataJson: "client-data",
        signature: "signature",
      },
    })
  })

  it("reports whether the U2F app ID was used", () => {
    expect(JSON.parse(securityKeyTokenOf(assertion, true)).extensions).toEqual({
      appid: true,
    })
    expect(JSON.parse(securityKeyTokenOf(assertion, false)).extensions).toEqual(
      { appid: false },
    )
  })
})
