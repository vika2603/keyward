// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest"
import { ContentScriptContext } from "wxt/utils/content-script-context"
import {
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
          clientDataJSON: "AQ",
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
