import type { Page } from "playwright-core"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { PASSKEY_CONTROL_EVENT } from "@/content/passkey-events"
import { p1363FromDerSignature } from "@/lib/passkeys/test-support"
import {
  COSE_ALG_ES256,
  createPasskeyCredential,
  fromBase64Url,
  toBase64Url,
} from "@/lib/passkeys/webauthn"
import {
  clickOverlay,
  clickToClose,
  type ExtensionHarness,
  launchExtension,
  promptHeading,
} from "./harness"
import { type MockBitwardenServer, startMockBitwarden } from "./mock-bitwarden"
import { startTestSite, type TestSiteServer } from "./test-site"

/**
 * Opens the page and waits until the content script has told the page's passkey bridge whether it
 * takes modal requests, which it first does once it has its configuration.
 */
async function openConfiguredPage(page: Page, url: string): Promise<void> {
  await page.addInitScript((eventName) => {
    document.addEventListener(eventName, (event) => {
      const detail = (event as CustomEvent<{ type?: unknown } | null>).detail
      if (detail?.type !== "config") return
      ;(
        window as unknown as { __passkeyConfigured: boolean }
      ).__passkeyConfigured = true
    })
  }, PASSKEY_CONTROL_EVENT)
  await page.goto(url, { waitUntil: "networkidle" })
  await page.waitForFunction(
    () =>
      (window as unknown as { __passkeyConfigured?: boolean })
        .__passkeyConfigured === true,
  )
}

async function verifyDerAssertion(
  spkiBase64Url: string,
  response: {
    clientDataJSON: string
    authenticatorData: string
    signature: string
  },
): Promise<boolean> {
  const publicKey = await crypto.subtle.importKey(
    "spki",
    fromBase64Url(spkiBase64Url),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  )
  const authData = fromBase64Url(response.authenticatorData)
  const clientData = fromBase64Url(response.clientDataJSON)
  const clientDataHash = new Uint8Array(
    await crypto.subtle.digest("SHA-256", clientData),
  )
  const signedData = new Uint8Array(authData.length + clientDataHash.length)
  signedData.set(authData, 0)
  signedData.set(clientDataHash, authData.length)
  return crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    publicKey,
    p1363FromDerSignature(fromBase64Url(response.signature)),
    signedData,
  )
}

describe("E2E 06 — Full WebAuthn Passkeys (Conditional, Modal Create/Get, Native Passthrough) & HTTP Basic Auth", () => {
  let extension: ExtensionHarness
  let bitwarden: MockBitwardenServer
  let site: TestSiteServer

  beforeAll(async () => {
    bitwarden = await startMockBitwarden()
    site = await startTestSite()
    extension = await launchExtension()
  })

  afterAll(async () => {
    await extension?.close()
    await bitwarden?.close()
    await site?.close()
  })

  it("signs conditional WebAuthn passkey via inline menu and shows native system fallback", async () => {
    const { stored, credential: created } = await createPasskeyCredential({
      rpId: "localhost",
      rpName: "Localhost E2E",
      challenge: toBase64Url(new Uint8Array([1, 2, 3, 4])),
      userId: toBase64Url(new TextEncoder().encode("cond-user-handle")),
      userName: "cond-alice@localhost",
      userDisplayName: "Conditional Alice",
      pubKeyCredParams: [COSE_ALG_ES256],
      excludeCredentials: [],
      origin: site.origin,
      crossOrigin: false,
    })
    bitwarden.reset({
      ciphers: [
        {
          Id: "cond-passkey-login",
          Type: 1,
          Edit: true,
          Reprompt: 0,
          Name: bitwarden.encrypt("Localhost Passkey"),
          Login: {
            Username: bitwarden.encrypt("cond-alice@localhost"),
            Password: bitwarden.encrypt("CondPass!2026"),
            Uris: [{ Uri: bitwarden.encrypt(site.origin), Match: null }],
            Fido2Credentials: [bitwarden.encryptPasskey(stored)],
          },
        },
      ],
    })
    await extension.seedBitwarden({ server: bitwarden })

    const page = await extension.context.newPage()
    await page.goto(`${site.origin}/passkey`, { waitUntil: "networkidle" })
    await page.locator("#pk-user").click()

    const menuFrame = page.frameLocator(`iframe[src*="inline-menu.html"]`)
    const bwRow = menuFrame
      .getByRole("menuitem")
      .filter({ hasText: "Passkey ·" })
    await bwRow.waitFor({ state: "visible", timeout: 10_000 })
    await menuFrame
      .getByRole("menuitem")
      .filter({ hasText: "System / Passwords App passkey" })
      .waitFor({ state: "visible", timeout: 5000 })

    // The row backgrounds on both sides must stop short of the divider.
    const spacing = await bwRow.evaluate((passkey) => {
      const section = passkey.parentElement
      const login = section?.previousElementSibling?.querySelector(
        "[data-login-id]:last-child",
      )
      if (!section || !login) throw new Error("Missing login before passkeys")
      const top = section.getBoundingClientRect().top
      const line = parseFloat(getComputedStyle(section).borderTopWidth)
      return {
        above: top - login.getBoundingClientRect().bottom,
        below: passkey.getBoundingClientRect().top - top - line,
      }
    })
    expect(spacing).toEqual({ above: 6, below: 6 })

    await clickOverlay(menuFrame, bwRow)

    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (window as unknown as { __passkeyResult?: unknown })
                .__passkeyResult,
          ),
        { timeout: 5000 },
      )
      .not.toBeNull()

    const result = (await page.evaluate(
      () =>
        (window as unknown as { __passkeyResult: Record<string, unknown> })
          .__passkeyResult,
    )) as {
      id: string
      type: string
      response: {
        clientDataJSON: string
        authenticatorData: string
        signature: string
      }
    }
    expect(result.id).toBe(created.id)
    expect(
      await verifyDerAssertion(created.response.publicKey, result.response),
    ).toBe(true)
    await page.close()
  })

  it("creates a modal WebAuthn passkey into Bitwarden and signs a modal assertion with it", async () => {
    bitwarden.reset({ ciphers: [] })
    await extension.seedBitwarden({
      server: bitwarden,
      settings: { appleEnabled: true },
    })

    const page = await extension.context.newPage()
    await openConfiguredPage(page, `${site.origin}/passkey?noConditional=1`)

    // 1. Trigger modal navigator.credentials.create() -> open popup on pending PasskeyView.
    const createPromise = page.evaluate(async () => {
      const cred = (await navigator.credentials.create({
        publicKey: {
          rp: { id: "localhost", name: "Localhost Modal" },
          extensions: { credProps: true },
          user: {
            id: new Uint8Array([42, 43, 44, 45]),
            name: "modal-alice@localhost",
            displayName: "Modal Alice",
          },
          challenge: new Uint8Array([1, 3, 5, 7, 9, 11]),
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        },
      })) as PublicKeyCredential | null
      return cred ? cred.toJSON() : null
    })

    const createPopup = await extension.openRequestedPopup("passkey")
    await createPopup
      .getByText("Save passkey for localhost")
      .waitFor({ state: "visible", timeout: 10_000 })
    await clickToClose(
      createPopup.getByRole("button", { name: /Save as new login/ }),
    )

    const createdJson = (await createPromise) as {
      id: string
      response: { publicKey: string }
    } | null
    expect(createdJson?.id).toBeTruthy()
    expect(bitwarden.state.ciphers.length).toBe(1)

    // 2. Trigger modal navigator.credentials.get() -> pick the newly saved passkey & verify signature!
    const getPromise = page.evaluate(async () => {
      const cred = (await navigator.credentials.get({
        publicKey: {
          rpId: "localhost",
          challenge: new Uint8Array([2, 4, 6, 8, 10, 12]),
          userVerification: "preferred",
        },
      })) as PublicKeyCredential | null
      return cred ? cred.toJSON() : null
    })

    const getPopup = await extension.openRequestedPopup("passkey")
    await getPopup
      .getByText("Sign in to localhost")
      .waitFor({ state: "visible", timeout: 10_000 })
    await getPopup
      .getByRole("heading", { name: "Saved passkeys" })
      .waitFor({ timeout: 5000 })
    if (process.env.KEYWARD_UI_SHOTS_DIR) {
      await getPopup.setViewportSize({ width: 380, height: 600 })
      await getPopup.screenshot({
        path: `${process.env.KEYWARD_UI_SHOTS_DIR}/passkey-chooser.png`,
      })
    }
    await clickToClose(
      getPopup.getByRole("button", { name: /modal-alice@localhost/ }),
    )

    const assertedJson = (await getPromise) as {
      id: string
      response: {
        clientDataJSON: string
        authenticatorData: string
        signature: string
      }
    } | null
    expect(createdJson).toMatchObject({
      clientExtensionResults: { credProps: { rk: true } },
    })
    expect(assertedJson?.id).toBe(createdJson?.id)
    expect(
      Uint8Array.fromBase64(assertedJson?.response.authenticatorData ?? "", {
        alphabet: "base64url",
      })[32],
    ).toBe(0x19)
    expect(
      await verifyDerAssertion(
        createdJson?.response.publicKey ?? "",
        assertedJson?.response ?? {
          clientDataJSON: "",
          authenticatorData: "",
          signature: "",
        },
      ),
    ).toBe(true)
    await page.close()
  })

  it("uses the native authenticator for required verification even with Bitwarden enabled", async () => {
    await extension.seedBitwarden({ server: bitwarden })
    const page = await extension.context.newPage()
    await openConfiguredPage(page, `${site.origin}/passkey?noConditional=1`)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send("WebAuthn.enable")
    await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    })
    const result = await page.evaluate(async () => {
      let bridged = 0
      document.addEventListener(
        "keyward:passkey-bridge-request",
        () => bridged++,
      )
      const created = (await navigator.credentials.create({
        publicKey: {
          rp: { name: "Localhost", id: "localhost" },
          user: {
            id: new Uint8Array([1]),
            name: "native",
            displayName: "Native",
          },
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          authenticatorSelection: {
            userVerification: "required",
            residentKey: "required",
          },
          timeout: 5000,
        },
      })) as PublicKeyCredential
      const signed = (await navigator.credentials.get({
        publicKey: {
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          allowCredentials: [{ type: "public-key", id: created.rawId }],
          userVerification: "required",
          timeout: 5000,
        },
      })) as PublicKeyCredential
      const flags =
        new Uint8Array(
          (signed.response as AuthenticatorAssertionResponse).authenticatorData,
        )[32] ?? 0
      return { same: created.id === signed.id, uv: !!(flags & 4), bridged }
    })
    expect(result).toEqual({ same: true, uv: true, bridged: 0 })
    await page.close()
  })

  it("cancels a pending request and times out its retry without leaking the first response", async () => {
    bitwarden.reset({ ciphers: [] })
    await extension.seedBitwarden({ server: bitwarden, unlocked: false })
    const page = await extension.context.newPage()
    await openConfiguredPage(page, `${site.origin}/passkey?noConditional=1`)
    const result = await page.evaluate(async () => {
      const requests: string[] = []
      const controller = new AbortController()
      document.addEventListener("keyward:passkey-bridge-request", (event) => {
        const { kind } = (event as CustomEvent).detail
        requests.push(kind)
        if (requests.length === 1) queueMicrotask(() => controller.abort())
      })
      async function get(signal?: AbortSignal) {
        try {
          await navigator.credentials.get({
            signal,
            publicKey: {
              challenge: crypto.getRandomValues(new Uint8Array(32)),
              timeout: 300,
            },
          })
          return "unexpected"
        } catch (error) {
          return (error as Error).name
        }
      }
      const first = await get(controller.signal)
      const second = await get()
      return { first, second, requests }
    })
    expect(result).toEqual({
      first: "AbortError",
      second: "NotAllowedError",
      requests: ["get", "cancel", "get", "cancel"],
    })
    await page.close()
  })

  it("shows one system action below locked vaults and hands the request to the browser's own passkeys", async () => {
    bitwarden.reset({ ciphers: [] })
    // A locked account keeps the chooser open although it has no passkey for the site.
    await extension.seedBitwarden({
      server: bitwarden,
      unlocked: false,
      settings: { appleEnabled: true },
    })

    const page = await extension.context.newPage()
    await openConfiguredPage(page, `${site.origin}/passkey?noConditional=1`)

    // The browser's own passkey stands in for one in Passwords.
    const keyPair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    )
    const privateKey = new Uint8Array(
      await crypto.subtle.exportKey("pkcs8", keyPair.privateKey),
    )
    const credentialId = new Uint8Array([7, 7, 7, 7, 1, 2, 3, 4])
    const cdp = await page.context().newCDPSession(page)
    await cdp.send("WebAuthn.enable")
    const { authenticatorId } = await cdp.send(
      "WebAuthn.addVirtualAuthenticator",
      {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      },
    )
    await cdp.send("WebAuthn.addCredential", {
      authenticatorId,
      credential: {
        credentialId: credentialId.toBase64(),
        isResidentCredential: true,
        rpId: "localhost",
        privateKey: privateKey.toBase64(),
        userHandle: new Uint8Array([9, 9, 9, 9]).toBase64(),
        signCount: 0,
      },
    })

    const getPromise = page.evaluate(async (allowedId) => {
      const cred = (await navigator.credentials.get({
        publicKey: {
          rpId: "localhost",
          challenge: new Uint8Array([3, 1, 4, 1, 5, 9]),
          allowCredentials: [
            {
              type: "public-key",
              id: Uint8Array.fromBase64(allowedId, { alphabet: "base64url" }),
            },
          ],
          userVerification: "preferred",
        },
      })) as PublicKeyCredential | null
      return cred ? cred.id : null
    }, toBase64Url(credentialId))

    const popup = await extension.openRequestedPopup("passkey")
    await popup
      .getByRole("heading", { name: "Locked vaults" })
      .waitFor({ timeout: 5000 })
    expect(await popup.getByRole("button", { name: /Passwords/ }).count()).toBe(
      1,
    )
    await clickToClose(
      popup
        .locator("footer")
        .getByRole("button", { name: /Open system passkey dialog/ }),
    )

    expect(await getPromise).toBe(toBase64Url(credentialId))
    await page.close()
  })

  it("passes modal WebAuthn straight through to native browser when no Bitwarden account is configured", async () => {
    await extension.clearStorage()
    const page = await extension.context.newPage()
    await page.addInitScript(() => {
      ;(window as unknown as { __bridgeRequests: number }).__bridgeRequests = 0
      document.addEventListener("keyward:passkey-bridge-request", () => {
        ;(window as unknown as { __bridgeRequests: number }).__bridgeRequests++
      })
    })
    await openConfiguredPage(page, `${site.origin}/passkey?noConditional=1`)

    const errorName = await page.evaluate(async () => {
      const controller = new AbortController()
      setTimeout(() => controller.abort(), 300)
      try {
        await navigator.credentials.create({
          signal: controller.signal,
          publicKey: {
            rp: { id: "localhost", name: "Localhost" },
            user: {
              id: new Uint8Array([1, 2, 3, 4]),
              name: "native@localhost",
              displayName: "Native",
            },
            challenge: new Uint8Array([9, 8, 7, 6]),
            pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          },
        })
        return null
      } catch (error) {
        return error instanceof Error ? error.name : String(error)
      }
    })

    const bridgeRequests = await page.evaluate(
      () =>
        (window as unknown as { __bridgeRequests: number }).__bridgeRequests,
    )
    expect(bridgeRequests).toBe(0)
    expect(errorName).toBeTruthy()
    await page.close()
  })

  it("answers HTTP Basic Auth challenges via Keyward popup chooser", async () => {
    bitwarden.reset({
      ciphers: [
        {
          Id: "basic-auth-login",
          Type: 1,
          Edit: true,
          Reprompt: 0,
          Name: bitwarden.encrypt("Router Admin"),
          Login: {
            Username: bitwarden.encrypt("router-admin"),
            Password: bitwarden.encrypt("Router!Secret#42"),
            Uris: [{ Uri: bitwarden.encrypt(site.origin), Match: null }],
          },
        },
      ],
    })
    await extension.seedBitwarden({ server: bitwarden })

    const page = await extension.context.newPage()
    const navPromise = page.goto(`${site.origin}/basic-auth`, {
      waitUntil: "domcontentloaded",
    })

    const authPopup = await extension.openRequestedPopup("httpAuth")
    await authPopup
      .getByText(/Sign in to localhost/)
      .waitFor({ state: "visible", timeout: 10_000 })
    await clickToClose(authPopup.getByRole("button", { name: /router-admin/ }))

    await navPromise
    await expect
      .poll(() => page.locator("#auth-ok").textContent(), { timeout: 5000 })
      .toBe("router-admin:Router!Secret#42")
    await page.close()
  })

  it("signs in to an HTTP auth site with a login typed in the popup, then offers to save it", async () => {
    bitwarden.reset({ ciphers: [] })
    await extension.seedBitwarden({ server: bitwarden })

    // Another origin than the test above, whose login the browser would otherwise send unasked.
    const origin = site.origin.replace("localhost", "127.0.0.1")
    const page = await extension.context.newPage()
    const navPromise = page.goto(`${origin}/basic-auth`, {
      waitUntil: "domcontentloaded",
    })

    const authPopup = await extension.openRequestedPopup("httpAuth")
    await authPopup
      .getByText(/Sign in to 127\.0\.0\.1/)
      .waitFor({ state: "visible", timeout: 10_000 })
    await authPopup.getByLabel("Username", { exact: true }).fill("typed-admin")
    await authPopup
      .getByLabel("Password", { exact: true })
      .fill("Typed!Secret#7")
    await clickToClose(authPopup.getByRole("button", { name: "Sign in" }))

    await navPromise
    await expect
      .poll(() => page.locator("#auth-ok").textContent(), { timeout: 5000 })
      .toBe("typed-admin:Typed!Secret#7")

    const promptFrame = page.frameLocator(`iframe[src*="save-prompt.html"]`)
    await promptHeading(promptFrame, "Save this login?").waitFor({
      state: "visible",
      timeout: 10_000,
    })
    await clickOverlay(
      promptFrame,
      promptFrame.getByRole("button", { name: "Save", exact: true }),
    )
    await expect
      .poll(() => bitwarden.state.ciphers.length, { timeout: 10_000 })
      .toBe(1)
    const savedLogin = bitwarden.state.ciphers[0]?.Login as Record<
      string,
      unknown
    >
    expect(bitwarden.decrypt(savedLogin.Username)).toBe("typed-admin")
    expect(bitwarden.decrypt(savedLogin.Password)).toBe("Typed!Secret#7")
    await page.close()
  })
})
