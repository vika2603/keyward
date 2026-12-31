import {
  type PasskeyAssertionOutcome,
  type PasskeyAssertionRequest,
  requestPasskeyAssertion,
} from "@/lib/passkeys/passkey-assertion"
import { passkeyPrfSalt } from "@/lib/providers/bitwarden/passkey-login"
import { securityKeyTokenOf } from "@/lib/providers/bitwarden/security-key"
import {
  type CustomEndpoints,
  webVaultUrl,
} from "@/lib/providers/bitwarden/server"
import type { SignInFlow } from "@/lib/providers/bitwarden/sign-in"
import { VaultError } from "@/lib/providers/types"
import { passkeyAssertion, prfOutputOf } from "./handlers/validation"

function signInCancelled(): VaultError {
  return new VaultError("The passkey request was cancelled", "cancelled")
}

function signInFailed(message: string): VaultError {
  return new VaultError(message, "bitwarden.signInFailed")
}

function successfulOutcome(
  outcome: PasskeyAssertionOutcome,
): Extract<PasskeyAssertionOutcome, { kind: "asserted" }> {
  if (outcome.kind === "cancelled") throw signInCancelled()
  if (outcome.kind === "failed") throw signInFailed(outcome.message)
  return outcome
}

/** Resolves once the tab has loaded; rejects as cancelled when the user closes it first. */
function tabLoaded(tabId: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (settle: () => void) => {
      browser.tabs.onUpdated.removeListener(onUpdated)
      browser.tabs.onRemoved.removeListener(onRemoved)
      settle()
    }
    const onUpdated = (updatedTabId: number, change: { status?: string }) => {
      if (updatedTabId === tabId && change.status === "complete")
        finish(resolve)
    }
    const onRemoved = (removedTabId: number) => {
      if (removedTabId === tabId) finish(() => reject(signInCancelled()))
    }
    browser.tabs.onUpdated.addListener(onUpdated)
    browser.tabs.onRemoved.addListener(onRemoved)
    browser.tabs.get(tabId).then(
      (tab) => {
        if (tab.status === "complete") finish(resolve)
      },
      () => finish(() => reject(signInCancelled())),
    )
  })
}

/**
 * Asks for the passkey in a window of the server's web vault, which it closes again. The request
 * runs in Keyward's isolated world there, so the passkey's client data carries the vault's origin,
 * which the server accepts, and the page's own scripts see nothing.
 */
async function passkeyFromVaultWindow(
  webVault: string,
  request: PasskeyAssertionRequest,
): Promise<PasskeyAssertionOutcome> {
  const vaultWindow = await browser.windows.create({
    url: webVault,
    type: "popup",
    focused: true,
    width: 480,
    height: 640,
  })
  const tabId = vaultWindow?.tabs?.[0]?.id
  try {
    if (tabId === undefined) throw signInFailed("The vault window has no tab")
    await tabLoaded(tabId)
    const [injection] = await browser.scripting
      .executeScript({
        target: { tabId },
        func: requestPasskeyAssertion,
        args: [request],
      })
      .catch(async (error: unknown) => {
        // Closing the window while the dialog is open ends the script with the tab.
        const tabOpen = await browser.tabs.get(tabId).then(
          () => true,
          () => false,
        )
        throw tabOpen ? error : signInCancelled()
      })
    const outcome = injection?.result
    if (!outcome) throw signInFailed("The vault page gave no passkey")
    return outcome
  } finally {
    if (vaultWindow?.id !== undefined)
      await browser.windows.remove(vaultWindow.id).catch(() => {})
  }
}

/**
 * Signs in to a Bitwarden account with a passkey instead of the master password. A server accepts
 * passkeys asked for by its own web vault or its official extensions only, so Keyward asks in a
 * window of the web vault rather than in its own page. Returns the signed-in account's ID.
 */
export async function signInWithPasskey(
  signInFlow: SignInFlow,
  server: string,
  endpoints: CustomEndpoints | undefined,
  parentId?: number,
): Promise<string> {
  const { token, request } = await signInFlow.passkeyChallenge(
    server,
    endpoints,
    parentId,
  )
  const webVault = webVaultUrl(server)
  const outcome = await passkeyFromVaultWindow(webVault, {
    ...request,
    allowCredentials: [],
    prfSalt: await passkeyPrfSalt(),
    expectedOrigin: new URL(webVault).origin,
  })
  const asserted = successfulOutcome(outcome)
  return signInFlow.signInWithPasskey(
    server,
    endpoints,
    {
      token,
      assertion: passkeyAssertion(asserted.assertion),
      prfOutput: prfOutputOf(asserted.prfOutput),
    },
    parentId,
  )
}

/**
 * Completes the second step of the waiting sign-in with a passkey or security key, asked for in a
 * window of the web vault for the same reason as a passkey sign-in. Returns the account's ID.
 */
export async function signInWithSecurityKey(
  signInFlow: SignInFlow,
  parentId?: number,
): Promise<string> {
  const { webVault, request } = await signInFlow.securityKeyChallenge(parentId)
  const outcome = await passkeyFromVaultWindow(webVault, {
    ...request,
    expectedOrigin: new URL(webVault).origin,
  })
  const asserted = successfulOutcome(outcome)
  return signInFlow.submitSecondStep(
    "securityKey",
    securityKeyTokenOf(
      passkeyAssertion(asserted.assertion),
      asserted.appidUsed,
    ),
    parentId,
  )
}
