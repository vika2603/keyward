import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { PasskeyPrompt } from "@/background/passkey-prompt"
import { COSE_ALG_ES256 } from "@/lib/passkeys/webauthn"
import { accountIdOf } from "@/lib/providers/bitwarden/account-store"
import { BitwardenProvider } from "@/lib/providers/bitwarden/bitwarden-provider"
import {
  sdk,
  seedUnlockedAccount,
  testVaultCrypto,
} from "@/lib/providers/bitwarden/test-sdk"
import { vaultIdOf } from "@/lib/providers/bitwarden/vault-id"
import { updateSettings } from "@/lib/settings"

vi.mock("@/background/page", () => ({
  frameUrl: vi.fn(async () => new URL("https://example.com/login")),
}))

const SERVER = "https://vault.example.test"
const ACCOUNT_ID = accountIdOf(SERVER, "user-p6")
const VAULT = vaultIdOf(ACCOUNT_ID)

const userKey = sdk.make_user_key_aes256_cbc_hmac()
const encUser = (text: string) => sdk.symmetric_encrypt_string(text, userKey)

function makeSync(ciphers: Record<string, unknown>[]) {
  return {
    Profile: { Organizations: [] },
    Folders: [],
    Collections: [],
    Ciphers: ciphers,
  }
}

describe("PasskeyPrompt with Bitwarden and Passwords side by side", () => {
  let ciphers: Record<string, unknown>[]
  let provider: BitwardenProvider

  beforeEach(async () => {
    fakeBrowser.reset()
    ciphers = [
      {
        Id: "login-1",
        Type: 1,
        Edit: true,
        Reprompt: 0,
        Name: encUser("Example"),
        Login: {
          Username: encUser("alice@example.com"),
          Password: encUser("secret"),
          Uris: [{ Uri: encUser("https://example.com"), Match: null }],
        },
      },
    ]

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init: RequestInit = {}) => {
        const target = String(url)
        const method = init.method ?? "GET"
        const body =
          typeof init.body === "string"
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : null

        if (target.endsWith("/ciphers") && method === "POST" && body) {
          const created = {
            Id: `cipher-${ciphers.length + 1}`,
            Type: body.type,
            Edit: true,
            Reprompt: 0,
            Name: body.name,
            Login: {
              Username: (body.login as Record<string, unknown>).username,
              Password: (body.login as Record<string, unknown>).password,
              Uris: (body.login as Record<string, unknown>).uris,
              Fido2Credentials: (body.login as Record<string, unknown>)
                .fido2Credentials,
            },
          }
          ciphers.push(created)
          return Response.json(created)
        }
        if (target.includes("/ciphers/") && method === "PUT" && body) {
          const id = target.split("/").pop()
          const index = ciphers.findIndex((c) => c.Id === id)
          if (index >= 0) {
            ciphers[index] = {
              ...ciphers[index],
              Name: body.name,
              Login: {
                ...(ciphers[index]?.Login as Record<string, unknown>),
                Fido2Credentials: (body.login as Record<string, unknown>)
                  .fido2Credentials,
              },
            }
          }
          return Response.json(ciphers[index] ?? {})
        }
        if (target.includes("/sync")) return Response.json(makeSync(ciphers))
        return Response.json({})
      }),
    )

    provider = new BitwardenProvider(async () => testVaultCrypto)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  async function seedUnlockedBitwarden() {
    await seedUnlockedAccount({
      server: SERVER,
      userId: "user-p6",
      email: "alice@example.test",
      userKey,
      syncData: makeSync(ciphers),
    })
  }

  it("passes pure Apple Passwords users straight through to native WebAuthn without opening popup", async () => {
    const openChooser = vi.fn(async () => {})
    const prompt = new PasskeyPrompt(provider, openChooser)

    // Zero Bitwarden accounts configured -> immediate native fallback.
    const getOutcome = await prompt.handleGet(1, 0, "req-1", {
      rpId: "example.com",
      challenge: "AAAA",
      allowCredentials: [],
      origin: "https://example.com",
      crossOrigin: false,
    })
    expect(getOutcome).toEqual({ kind: "fallback" })

    const createOutcome = await prompt.handleCreate(1, 0, "req-2", {
      rpId: "example.com",
      rpName: "Example",
      challenge: "AAAA",
      userId: "BBBB",
      userName: "alice",
      userDisplayName: "Alice",
      pubKeyCredParams: [COSE_ALG_ES256],
      excludeCredentials: [],
      origin: "https://example.com",
      crossOrigin: false,
    })
    expect(createOutcome).toEqual({ kind: "fallback" })
    expect(openChooser).not.toHaveBeenCalled()
  })

  it("falls back automatically when Bitwarden has no matching passkey, and supports one-click system fallback", async () => {
    await seedUnlockedBitwarden()
    const openChooser = vi.fn(async () => {})
    const prompt = new PasskeyPrompt(provider, openChooser)

    // Unlocked Bitwarden has no passkeys for example.com yet -> immediate fallback to Apple Passwords / hardware key.
    const noMatch = await prompt.handleGet(1, 0, "req-none", {
      rpId: "example.com",
      challenge: "AAAA",
      allowCredentials: [],
      origin: "https://example.com",
      crossOrigin: false,
    })
    expect(noMatch).toEqual({ kind: "fallback" })
    expect(openChooser).not.toHaveBeenCalled()

    // Spoofed RP ID is rejected with SecurityError.
    const spoofed = await prompt.handleGet(1, 0, "req-spoof", {
      rpId: "evil.com",
      challenge: "AAAA",
      allowCredentials: [],
      origin: "https://example.com",
      crossOrigin: false,
    })
    expect(spoofed).toMatchObject({ kind: "error", name: "SecurityError" })

    // Create flow opens popup and supports explicit one-click system fallback.
    const pendingCreate = prompt.handleCreate(1, 0, "req-create", {
      rpId: "example.com",
      rpName: "Example",
      challenge: "AAAA",
      userId: "BBBB",
      userName: "alice",
      userDisplayName: "Alice",
      pubKeyCredParams: [COSE_ALG_ES256],
      excludeCredentials: [],
      origin: "https://example.com",
      crossOrigin: false,
    })
    // Wait a microtask for popup open.
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(openChooser).toHaveBeenCalledTimes(1)
    prompt.showing()
    const view = await prompt.view()
    expect(view?.kind).toBe("create")
    expect(view?.saveTargets).toHaveLength(1)
    expect(view?.saveTargets[0]?.existingLogins[0]?.id).toBe("login-1")

    prompt.fallback()
    expect(await pendingCreate).toEqual({ kind: "fallback" })
  })

  it("saves no passkey to a vault the site's rules left out after the prompt opened", async () => {
    await seedUnlockedBitwarden()
    const openChooser = vi.fn(async () => {})
    const prompt = new PasskeyPrompt(provider, openChooser)
    const pendingCreate = prompt.handleCreate(1, 0, "req-moved", {
      rpId: "example.com",
      rpName: "Example",
      challenge: "AAAA",
      userId: "BBBB",
      userName: "alice",
      userDisplayName: "Alice",
      pubKeyCredParams: [COSE_ALG_ES256],
      excludeCredentials: [],
      origin: "https://example.com",
      crossOrigin: false,
    })
    await vi.waitFor(() => expect(openChooser).toHaveBeenCalledTimes(1))
    prompt.showing()
    await updateSettings({
      sites: [
        { site: "example.com", rules: [], behavior: { vaults: ["apple"] } },
      ],
    })
    const before = ciphers.length
    await expect(prompt.savePasskey(VAULT, null)).rejects.toMatchObject({
      code: "unknownVault",
    })
    expect(ciphers).toHaveLength(before)
    prompt.fallback()
    expect(await pendingCreate).toEqual({ kind: "fallback" })
  })

  it("leaves passkeys to the browser on a site whose rules name only Passwords", async () => {
    await seedUnlockedBitwarden()
    await updateSettings({
      sites: [
        { site: "example.com", rules: [], behavior: { vaults: ["apple"] } },
      ],
    })
    const openChooser = vi.fn(async () => {})
    const prompt = new PasskeyPrompt(provider, openChooser)
    const outcome = await prompt.handleCreate(1, 0, "req-apple", {
      rpId: "example.com",
      rpName: "Example",
      challenge: "AAAA",
      userId: "BBBB",
      userName: "alice",
      userDisplayName: "Alice",
      pubKeyCredParams: [COSE_ALG_ES256],
      excludeCredentials: [],
      origin: "https://example.com",
      crossOrigin: false,
    })
    expect(outcome).toEqual({ kind: "fallback" })
    expect(openChooser).not.toHaveBeenCalled()
  })
})
