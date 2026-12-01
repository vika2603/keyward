/**
 * Asking the browser for a passkey assertion with a PRF output, in whichever page runs the request.
 * Binary values are base64url text, so a request and its outcome can cross into and out of a page
 * that Keyward injects the request into.
 */

/** A passkey request with the PRF input to evaluate. */
export interface PrfAssertionRequest {
  challenge: string
  rpId: string
  timeout?: number
  userVerification: UserVerificationRequirement
  /** The passkeys to choose from; empty for any discoverable passkey of the relying party. */
  allowCredentials: string[]
  prfSalt: string
  /** Asks only when the page has this origin, for a page that may have been redirected. */
  expectedOrigin?: string
}

/** A passkey assertion, each binary part in base64url. */
export interface PasskeyAssertion {
  id: string
  rawId: string
  authenticatorData: string
  clientDataJSON: string
  signature: string
  userHandle: string | null
}

export type PrfAssertionOutcome =
  | {
      kind: "asserted"
      assertion: PasskeyAssertion
      /** Null when the passkey or the browser does not support PRF. */
      prfOutput: string | null
    }
  | { kind: "cancelled" }
  | { kind: "failed"; message: string }

/**
 * Asks for the passkey and reports what happened, closing the dialog included. Chrome injects a
 * function's source alone, so this one uses nothing from outside its body.
 */
export async function requestPrfAssertion(
  request: PrfAssertionRequest,
): Promise<PrfAssertionOutcome> {
  /** How long a page without focus may take to get it; the dialog refuses such a page. */
  const focusWaitMs = 30_000
  const encode = (source: BufferSource) => {
    const bytes =
      source instanceof ArrayBuffer
        ? new Uint8Array(source)
        : new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
    return bytes.toBase64({ alphabet: "base64url", omitPadding: true })
  }
  const decode = (text: string) =>
    Uint8Array.fromBase64(text, { alphabet: "base64url" })

  const isExpectedPage =
    !request.expectedOrigin || location.origin === request.expectedOrigin
  if (!isExpectedPage)
    return {
      kind: "failed",
      message: `The passkey page opened another site: ${location.origin}`,
    }
  if (!document.hasFocus()) {
    // The user can click the window meanwhile.
    await new Promise((resolve) => {
      window.addEventListener("focus", resolve, { once: true })
      setTimeout(resolve, focusWaitMs)
    })
  }
  try {
    const credential = await navigator.credentials.get({
      publicKey: {
        challenge: decode(request.challenge),
        rpId: request.rpId,
        timeout: request.timeout,
        userVerification: request.userVerification,
        allowCredentials: request.allowCredentials.map((id) => ({
          type: "public-key",
          id: decode(id),
        })),
        extensions: { prf: { eval: { first: decode(request.prfSalt) } } },
      },
    })
    if (!(credential instanceof PublicKeyCredential))
      return { kind: "cancelled" }
    const response = credential.response
    if (!(response instanceof AuthenticatorAssertionResponse))
      return { kind: "cancelled" }
    const prfOutput = credential.getClientExtensionResults().prf?.results?.first
    return {
      kind: "asserted",
      assertion: {
        id: credential.id,
        rawId: encode(credential.rawId),
        authenticatorData: encode(response.authenticatorData),
        clientDataJSON: encode(response.clientDataJSON),
        signature: encode(response.signature),
        userHandle: response.userHandle ? encode(response.userHandle) : null,
      },
      prfOutput: prfOutput ? encode(prfOutput) : null,
    }
  } catch (error) {
    const closedByUser =
      error instanceof DOMException && error.name === "NotAllowedError"
    if (closedByUser) return { kind: "cancelled" }
    return {
      kind: "failed",
      message: error instanceof Error ? error.message : String(error),
    }
  }
}
