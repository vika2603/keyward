import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { PasskeyPrompt } from "@/background/passkey-prompt"
import { diagnostics } from "@/lib/diagnostics"
import { COSE_ALG_ES256 } from "@/lib/passkeys/webauthn"
import { accountIdOf } from "@/lib/providers/bitwarden/account-store"
import { BitwardenProvider } from "@/lib/providers/bitwarden/bitwarden-provider"
import {
  makeSync,
  stubPasskeyServer,
} from "@/lib/providers/bitwarden/test-passkey-server"
import {
  sdk,
  seedUnlockedAccount,
  testVaultCrypto,
} from "@/lib/providers/bitwarden/test-sdk"
import { vaultIdOf } from "@/lib/providers/bitwarden/vault-id"
import { updateSettings } from "@/lib/settings"
import { Providers } from "./providers"

vi.mock("@/background/page", () => ({
  frameUrl: vi.fn(async () => new URL("https://example.com/login")),
}))

const SERVER = "https://vault.example.test"
const ACCOUNT_ID = accountIdOf(SERVER, "user-p6")
const VAULT = vaultIdOf(ACCOUNT_ID)

const userKey = sdk.make_user_key_aes256_cbc_hmac()
const encUser = (text: string) => sdk.symmetric_encrypt_string(text, userKey)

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

    stubPasskeyServer(ciphers)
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

  it("traces cancellation and native fallback without logging WebAuthn request data", async ({
    onTestFinished,
  }) => {
    await seedUnlockedBitwarden()
    const prompt = new PasskeyPrompt(
      new Providers([provider]),
      vi.fn(async () => {}),
    )
    const request = {
      rpId: "example.com",
      challenge: "private-challenge",
      allowCredentials: [
        { id: "private-credential", type: "public-key" as const },
      ],
      origin: "https://example.com",
      crossOrigin: false,
    }
    diagnostics.setRecording(true)
    onTestFinished(() => {
      diagnostics.setRecording(false)
      diagnostics.clear()
    })
    const first = prompt.handleGet(1, 0, "private-request", request, 51)
    prompt.cancelRequest({ tabId: 1, frameId: 0 }, "private-request")
    await expect(first).resolves.toEqual({ kind: "cancel" })
    await expect(
      prompt.handleGet(
        1,
        0,
        "private-fallback",
        { ...request, userVerification: "required" },
        52,
      ),
    ).resolves.toEqual({ kind: "fallback" })
    expect(diagnostics.snapshot.entries).toMatchObject([
      {
        operation: "passkey.prepare",
        parentId: 52,
        status: "ok",
        result: { fallback: true, cancelled: false },
      },
      {
        operation: "passkey.prepare",
        parentId: 51,
        status: "cancelled",
        result: { fallback: false, cancelled: true },
      },
    ])
    expect(JSON.stringify(diagnostics.snapshot)).not.toMatch(
      /private-|example\.com/,
    )
  })
  it("cancels during discovery and allows a retry without a stale chooser", async () => {
    await seedUnlockedBitwarden()
    const open = vi.fn(async () => {})
    const prompt = new PasskeyPrompt(new Providers([provider]), open)
    const request = {
      rpId: "example.com",
      rpName: "Example",
      challenge: "AAAA",
      userId: "BBBB",
      userName: "a",
      userDisplayName: "A",
      pubKeyCredParams: [COSE_ALG_ES256],
      excludeCredentials: [],
      origin: "https://example.com",
      crossOrigin: false,
    }
    const first = prompt.handleCreate(1, 0, "first", request)
    prompt.cancelRequest({ tabId: 1, frameId: 0 }, "first")
    expect(await first).toEqual({ kind: "cancel" })
    expect(open).not.toHaveBeenCalled()
    const second = prompt.handleCreate(1, 0, "second", request)
    await vi.waitFor(() => expect(open).toHaveBeenCalledOnce())
    expect(await prompt.handleCreate(1, 0, "third", request)).toMatchObject({
      name: "NotAllowedError",
    })
    prompt.cancelRequest({ tabId: 1, frameId: 0 }, "second")
    expect(await second).toEqual({ kind: "cancel" })
    expect(prompt.active).toBe(false)
    expect(
      await prompt.handleCreate(1, 0, "native", {
        ...request,
        userVerification: "required",
      }),
    ).toEqual({ kind: "fallback" })
    expect(
      await prompt.handleCreate(1, 0, "rsa", {
        ...request,
        pubKeyCredParams: [-257],
      }),
    ).toEqual({ kind: "fallback" })
    expect(open).toHaveBeenCalledOnce()
  })

  it("passes pure Apple Passwords users straight through to native WebAuthn without opening popup", async () => {
    const openChooser = vi.fn(async () => {})
    const prompt = new PasskeyPrompt(new Providers([provider]), openChooser)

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
    const prompt = new PasskeyPrompt(new Providers([provider]), openChooser)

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
    prompt.cancelRequest({ tabId: 2, frameId: 0 }, "req-create")
    prompt.cancelRequest({ tabId: 1, frameId: 2 }, "req-create")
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
    const prompt = new PasskeyPrompt(new Providers([provider]), openChooser)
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
    const prompt = new PasskeyPrompt(new Providers([provider]), openChooser)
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
