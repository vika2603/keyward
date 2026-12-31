import { describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { PasskeyPrompt } from "@/background/passkey-prompt"
import { diagnostics } from "@/lib/diagnostics"
import { COSE_ALG_ES256 } from "@/lib/passkeys/webauthn"
import { BitwardenProvider } from "@/lib/providers/bitwarden/bitwarden-provider"
import { passkeyVault } from "@/lib/providers/bitwarden/test-passkey-server"
import { testVaultCrypto } from "@/lib/providers/bitwarden/test-sdk"
import { updateSettings } from "@/lib/settings"
import { expectErrorCode } from "@/lib/test-support"
import { Providers } from "./providers"

vi.mock("@/background/page", () => ({
  frameUrl: vi.fn(async () => new URL("https://example.com/login")),
}))

const site = {
  rpId: "example.com",
  challenge: "AAAA",
  origin: "https://example.com",
  crossOrigin: false,
}
const assertion = { ...site, allowCredentials: [] }
const registration = {
  ...site,
  rpName: "Example",
  userId: "BBBB",
  userName: "alice",
  userDisplayName: "Alice",
  pubKeyCredParams: [COSE_ALG_ES256],
  excludeCredentials: [],
}

describe("PasskeyPrompt with Bitwarden and Passwords side by side", () => {
  it("traces cancellation and native fallback without logging WebAuthn request data", async ({
    onTestFinished,
  }) => {
    const { provider } = await passkeyVault()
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
    const { provider } = await passkeyVault()
    const open = vi.fn(async () => {})
    const prompt = new PasskeyPrompt(new Providers([provider]), open)
    const request = registration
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
    fakeBrowser.reset()
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    const openChooser = vi.fn(async () => {})
    const prompt = new PasskeyPrompt(new Providers([provider]), openChooser)

    const getOutcome = await prompt.handleGet(1, 0, "req-1", assertion)
    expect(getOutcome).toEqual({ kind: "fallback" })

    const createOutcome = await prompt.handleCreate(1, 0, "req-2", registration)
    expect(createOutcome).toEqual({ kind: "fallback" })
    expect(openChooser).not.toHaveBeenCalled()
  })

  it("falls back automatically when Bitwarden has no matching passkey, and supports one-click system fallback", async () => {
    const { provider } = await passkeyVault()
    const openChooser = vi.fn(async () => {})
    const prompt = new PasskeyPrompt(new Providers([provider]), openChooser)

    // Unlocked Bitwarden has no passkeys for example.com yet -> immediate fallback to Apple Passwords / hardware key.
    const noMatch = await prompt.handleGet(1, 0, "req-none", assertion)
    expect(noMatch).toEqual({ kind: "fallback" })
    expect(openChooser).not.toHaveBeenCalled()

    // Spoofed RP ID is rejected with SecurityError.
    const spoofed = await prompt.handleGet(1, 0, "req-spoof", {
      ...assertion,
      rpId: "evil.com",
    })
    expect(spoofed).toMatchObject({ kind: "error", name: "SecurityError" })

    // Create flow opens popup and supports explicit one-click system fallback.
    const pendingCreate = prompt.handleCreate(1, 0, "req-create", registration)
    await vi.waitFor(() => expect(openChooser).toHaveBeenCalledOnce())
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
    const { provider, ciphers, vaultId } = await passkeyVault()
    const openChooser = vi.fn(async () => {})
    const prompt = new PasskeyPrompt(new Providers([provider]), openChooser)
    const pendingCreate = prompt.handleCreate(1, 0, "req-moved", registration)
    await vi.waitFor(() => expect(openChooser).toHaveBeenCalledTimes(1))
    prompt.showing()
    await updateSettings({
      sites: [
        { site: "example.com", rules: [], behavior: { vaults: ["apple"] } },
      ],
    })
    const before = ciphers.length
    await expectErrorCode(prompt.savePasskey(vaultId, null), "unknownVault")
    expect(ciphers).toHaveLength(before)
    prompt.fallback()
    expect(await pendingCreate).toEqual({ kind: "fallback" })
  })

  it("leaves passkeys to the browser on a site whose rules name only Passwords", async () => {
    const { provider } = await passkeyVault()
    await updateSettings({
      sites: [
        { site: "example.com", rules: [], behavior: { vaults: ["apple"] } },
      ],
    })
    const openChooser = vi.fn(async () => {})
    const prompt = new PasskeyPrompt(new Providers([provider]), openChooser)
    const outcome = await prompt.handleCreate(1, 0, "req-apple", registration)
    expect(outcome).toEqual({ kind: "fallback" })
    expect(openChooser).not.toHaveBeenCalled()
  })
})
