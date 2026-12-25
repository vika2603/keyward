// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest"
import { ContentScriptContext } from "wxt/utils/content-script-context"
import {
  PASSKEY_BRIDGE_REQUEST_EVENT,
  PASSKEY_CONTROL_EVENT,
  PASSKEY_STATE_EVENT,
  type PasskeyControlDetail,
  type PasskeyStateDetail,
} from "@/content/passkey-events"
import passkeysScript from "@/entrypoints/passkeys.content"

/** Sends a control message as the content script does. */
function control(detail: PasskeyControlDetail): void {
  document.dispatchEvent(new CustomEvent(PASSKEY_CONTROL_EVENT, { detail }))
}

describe("the page's passkey bridge", () => {
  it("preserves native options for unsupported requests and cancels expired modal requests", async () => {
    const native = vi.fn(async (_options: unknown) => null)
    Object.defineProperty(navigator, "credentials", {
      value: { get: native.bind(null), create: native.bind(null) },
      configurable: true,
    })
    Object.defineProperty(window, "isSecureContext", {
      value: true,
      configurable: true,
    })
    passkeysScript.main(new ContentScriptContext("passkeys"))
    control({ type: "config", holdConditional: true, interceptModal: true })
    const kinds: string[] = []
    const record = (event: Event) =>
      kinds.push((event as CustomEvent).detail.kind)
    document.addEventListener(PASSKEY_BRIDGE_REQUEST_EVENT, record)
    try {
      const challenge = new Uint8Array([1, 2, 3])
      const key: PublicKeyCredentialCreationOptions = {
        challenge,
        rp: { name: "Example" },
        user: { id: challenge, name: "a", displayName: "A" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      }
      for (const extra of [
        { pubKeyCredParams: [{ type: "public-key", alg: -257 }] },
        {
          authenticatorSelection: { authenticatorAttachment: "cross-platform" },
        },
        { authenticatorSelection: { userVerification: "required" } },
        { attestation: "direct" },
        { extensions: { largeBlob: { support: "required" } } },
      ] as Partial<PublicKeyCredentialCreationOptions>[]) {
        const options = { publicKey: { ...key, ...extra } }
        await navigator.credentials.create(options)
        expect(native.mock.lastCall?.[0]).toBe(options)
      }
      const upgrade = { publicKey: key, mediation: "conditional" as const }
      await navigator.credentials.create(upgrade)
      expect(native.mock.lastCall?.[0]).toBe(upgrade)
      for (const extra of [
        { userVerification: "required" },
        { extensions: { prf: {} } },
        {
          allowCredentials: [
            { id: challenge, type: "public-key", transports: ["usb"] },
          ],
        },
      ] as Partial<PublicKeyCredentialRequestOptions>[]) {
        const options = { publicKey: { challenge, ...extra } }
        await navigator.credentials.get(options)
        expect(native.mock.lastCall?.[0]).toBe(options)
      }
      expect(kinds).toEqual([])
      await expect(
        navigator.credentials.get({ publicKey: { challenge, timeout: 10 } }),
      ).rejects.toMatchObject({ name: "NotAllowedError" })
      expect(kinds).toEqual(["get", "cancel"])
      const controller = new AbortController()
      const retry = navigator.credentials.create({
        publicKey: key,
        signal: controller.signal,
      })
      await Promise.resolve()
      controller.abort()
      await expect(retry).rejects.toMatchObject({ name: "AbortError" })
      expect(kinds).toEqual(["get", "cancel", "create", "cancel"])
    } finally {
      document.removeEventListener(PASSKEY_BRIDGE_REQUEST_EVENT, record)
    }
  })

  it("holds a conditional request, hands it to the browser on the menu's native choice, and resolves it with Keyward's passkey", async () => {
    const browserGet = vi.fn(
      (_options?: CredentialRequestOptions) =>
        new Promise<Credential | null>(() => {}),
    )
    const credentials = { get: browserGet, create: vi.fn() }
    Object.defineProperty(navigator, "credentials", {
      value: credentials,
      configurable: true,
    })
    Object.defineProperty(window, "isSecureContext", {
      value: true,
      configurable: true,
    })
    const states: PasskeyStateDetail["state"][] = []
    document.addEventListener(PASSKEY_STATE_EVENT, (event) => {
      states.push((event as CustomEvent<PasskeyStateDetail>).detail.state)
    })
    passkeysScript.main(new ContentScriptContext("passkeys"))
    control({ type: "config", holdConditional: true, interceptModal: true })

    const signedIn = navigator.credentials.get({
      mediation: "conditional",
      publicKey: { challenge: new Uint8Array([1, 2, 3]) },
    })
    expect(browserGet).not.toHaveBeenCalled()
    expect(states.at(-1)).toBe("waiting")

    control({ type: "useNative" })
    expect(browserGet).toHaveBeenCalledOnce()
    const nativeRequest = browserGet.mock.calls[0]?.[0]
    expect(nativeRequest?.mediation).toBe("optional")
    expect(states.at(-1)).toBe("none")

    control({
      type: "resolveConditional",
      credential: {
        id: "AQID",
        rawId: "AQID",
        authenticatorAttachment: "platform",
        response: {
          clientDataJSON: btoa(
            JSON.stringify({
              type: "webauthn.get",
              origin: window.location.origin,
              challenge: "AQID",
            }),
          ),
          authenticatorData: "Ag",
          signature: "Aw",
          userHandle: null,
        },
      },
    })
    expect(await signedIn).toMatchObject({ id: "AQID" })
    expect(nativeRequest?.signal?.aborted).toBe(true)
  })
})
