import type {
  PasskeyBridgeOutcome,
  PasskeyCreateRequest,
  PasskeyGetRequest,
  PasskeyPromptView,
} from "@/lib/passkeys/types"
import { COSE_ALG_ES256, isValidRpId } from "@/lib/passkeys/webauthn"
import { type FrameRef, VaultError } from "@/lib/providers/types"
import { getSettings, siteSettingsFor } from "@/lib/settings"
import { traceStep } from "@/lib/trace-method"
import { frameUrl } from "./page"
import { PopupPromptGate, type PopupPromptLifecycle } from "./popup-prompt"
import type { Providers } from "./providers"
import { isPaused } from "./site-pause"

type PendingPasskey = FrameRef & {
  requestId: string
  page: URL
} & (
    | { kind: "get"; request: PasskeyGetRequest }
    | { kind: "create"; request: PasskeyCreateRequest }
  )

/**
 * Coordinates modal WebAuthn `create` and `get` requests between a web frame and Keyward's popup.
 *
 * A site with no eligible vaults or matching keys falls back to native WebAuthn.
 * Locked vaults can still be unlocked in the chooser. The user may also switch
 * to a native authenticator, even after the prompt opens.
 */
export class PasskeyPrompt implements PopupPromptLifecycle {
  private readonly gate: PopupPromptGate<PendingPasskey, PasskeyBridgeOutcome>

  constructor(
    private readonly providers: Providers,
    openChooser: () => Promise<void>,
  ) {
    this.gate = new PopupPromptGate<PendingPasskey, PasskeyBridgeOutcome>(
      openChooser,
      {
        onShowTimeout: () => ({ kind: "fallback" }),
        onTimeout: () => ({ kind: "cancel" }),
        onLeave: () => ({ kind: "cancel" }),
      },
    )
  }

  // Cancellation can arrive while account discovery is still running, before gate.ask.
  private readonly preparing = new Set<FrameRef & { requestId: string }>()

  handleGet(
    tabId: number,
    frameId: number,
    requestId: string,
    raw: PasskeyGetRequest,
    parentId?: number,
  ) {
    return this.prepare({ tabId, frameId, requestId }, raw, parentId)
  }

  handleCreate(
    tabId: number,
    frameId: number,
    requestId: string,
    raw: PasskeyCreateRequest,
    parentId?: number,
  ) {
    return this.prepare({ tabId, frameId, requestId }, raw, parentId)
  }

  @traceStep("passkey.prepare", {
    parent: 2,
    result: (outcome: PasskeyBridgeOutcome) => ({
      fallback: outcome.kind === "fallback",
      cancelled: outcome.kind === "cancel",
      hasError: outcome.kind === "error",
    }),
  })
  private async prepare(
    ref: FrameRef & { requestId: string },
    raw: PasskeyGetRequest | PasskeyCreateRequest,
    parentId?: number,
  ): Promise<PasskeyBridgeOutcome> {
    if (
      raw.userVerification === "required" ||
      ("pubKeyCredParams" in raw &&
        raw.pubKeyCredParams.length > 0 &&
        !raw.pubKeyCredParams.includes(COSE_ALG_ES256))
    )
      return { kind: "fallback" }
    this.preparing.add(ref)
    try {
      const checked = await this.preflight(ref.tabId, ref.frameId, raw.rpId)
      if (!this.preparing.has(ref)) return { kind: "cancel" }
      if ("outcome" in checked) return checked.outcome
      const { page, rpId, crossOrigin } = checked
      if (crossOrigin || page.origin !== raw.origin) return { kind: "fallback" }
      const common = { rpId, origin: page.origin, crossOrigin }
      if ("allowCredentials" in raw) {
        const { passkeys, lockedVaults } = await this.providers.passkeysForPage(
          page,
          rpId,
          raw.allowCredentials,
          parentId,
        )
        if (!this.preparing.has(ref)) return { kind: "cancel" }
        if (!passkeys.length && !lockedVaults.length)
          return { kind: "fallback" }
        return this.promptUser({
          ...ref,
          kind: "get",
          page,
          request: { ...raw, ...common },
        })
      }
      const request = { ...raw, ...common }
      // If an unlocked vault already contains one of `excludeCredentials`, fail with InvalidStateError.
      if (request.excludeCredentials.length > 0) {
        const { passkeys } = await this.providers.passkeysForPage(
          page,
          request.rpId,
          request.excludeCredentials,
          parentId,
        )
        if (passkeys.length > 0) {
          return {
            kind: "error",
            name: "InvalidStateError",
            message: "A passkey for this account already exists in a vault.",
          }
        }
      }

      const { saveTargets, lockedVaults } =
        await this.providers.passkeySaveTargets(page, parentId)
      if (!this.preparing.has(ref)) return { kind: "cancel" }
      if (saveTargets.length === 0 && lockedVaults.length === 0)
        return { kind: "fallback" }

      return this.promptUser({ ...ref, kind: "create", page, request })
    } finally {
      this.preparing.delete(ref)
    }
  }

  /** Cancels a pending request if the page aborted it via `AbortSignal`. */
  cancelRequest(frame: FrameRef, requestId: string): void {
    for (const ref of this.preparing) {
      if (
        ref.tabId === frame.tabId &&
        ref.frameId === frame.frameId &&
        ref.requestId === requestId
      )
        this.preparing.delete(ref)
    }
    const pending = this.gate.current
    if (
      pending?.requestId === requestId &&
      pending.tabId === frame.tabId &&
      pending.frameId === frame.frameId
    )
      this.gate.settle({ kind: "cancel" })
  }

  /** Whether a modal WebAuthn passkey request is currently awaiting user choice. */
  get active(): boolean {
    return this.gate.busy
  }

  /** The popup connected to display the passkey prompt; returns what to call once it closes. */
  showing(): () => void {
    return this.gate.showing()
  }

  /** Current passkey prompt state for the popup; null once settled. */
  async view(parentId?: number): Promise<PasskeyPromptView | null> {
    const pending = this.gate.current
    if (!pending) return null
    if (pending.kind === "get") {
      const { passkeys, lockedVaults } = await this.providers.passkeysForPage(
        pending.page,
        pending.request.rpId,
        pending.request.allowCredentials,
        parentId,
      )
      return {
        kind: "get",
        rpId: pending.request.rpId,
        rpName: pending.request.rpId,
        origin: pending.request.origin,
        passkeys,
        saveTargets: [],
        lockedVaults,
        offersPasswords: (await getSettings()).appleEnabled,
      }
    }
    const { saveTargets, lockedVaults } =
      await this.providers.passkeySaveTargets(pending.page, parentId)
    return {
      kind: "create",
      rpId: pending.request.rpId,
      rpName: pending.request.rpName || pending.request.rpId,
      origin: pending.request.origin,
      passkeys: [],
      userName: pending.request.userName,
      userDisplayName: pending.request.userDisplayName,
      saveTargets,
      lockedVaults,
      offersPasswords: false,
    }
  }

  private async checkPage(pending: PendingPasskey) {
    const page = await frameUrl(pending.tabId, pending.frameId)
    if (this.gate.current !== pending || page?.origin !== pending.page.origin)
      throw new VaultError("The site stopped asking", "pageChanged")
  }

  /** Signs the pending `get` request with the selected passkey. */
  async choosePasskey(
    vaultId: string,
    loginId: string,
    credentialId: string,
    parentId?: number,
  ): Promise<void> {
    await this.gate.answer(async (pending) => {
      if (pending.kind !== "get")
        throw new VaultError("The site stopped asking", "pageChanged")
      await this.checkPage(pending)
      const credential = await this.providers.signPasskey(
        pending.page,
        vaultId,
        loginId,
        credentialId,
        pending.request,
        parentId,
      )
      await this.checkPage(pending)
      return { kind: "asserted", credential }
    })
  }

  /** Creates and saves a passkey for the pending `create` request. */
  async savePasskey(
    vaultId: string,
    loginId: string | null,
    parentId?: number,
  ): Promise<void> {
    await this.gate.answer(async (pending) => {
      if (pending.kind !== "create")
        throw new VaultError("The site stopped asking", "pageChanged")
      await this.checkPage(pending)
      const credential = await this.providers.createPasskey(
        pending.page,
        vaultId,
        loginId,
        pending.request,
        parentId,
      )
      await this.checkPage(pending)
      return { kind: "created", credential }
    })
  }

  /** Hands the pending request off to the browser's native WebAuthn (Apple Passwords / hardware key). */
  fallback(): void {
    this.gate.settle({ kind: "fallback" })
  }

  private async preflight(
    tabId: number,
    frameId: number,
    rawRpId: string,
  ): Promise<
    | { page: URL; rpId: string; crossOrigin: boolean }
    | { outcome: PasskeyBridgeOutcome }
  > {
    if (!(await this.providers.hasPasskeyAccounts()))
      return { outcome: { kind: "fallback" } }
    const page = await frameUrl(tabId, frameId)
    if (!page) {
      return {
        outcome: {
          kind: "error",
          name: "SecurityError",
          message: "Passkeys require a web page origin.",
        },
      }
    }
    const site = siteSettingsFor(await getSettings(), page.hostname)
    if (
      !site.enabled ||
      !site.takeOverPasskeys ||
      (await isPaused(tabId, page.hostname, frameId))
    )
      return { outcome: { kind: "fallback" } }
    const rpId = (rawRpId || page.hostname).trim().toLowerCase()
    if (!isValidRpId(rpId, page.origin)) {
      return {
        outcome: {
          kind: "error",
          name: "SecurityError",
          message: `The relying party ID "${rpId}" is not valid for ${page.origin}.`,
        },
      }
    }
    const top = frameId !== 0 ? await frameUrl(tabId, 0) : page
    const crossOrigin = top?.origin !== page.origin
    return { page, rpId, crossOrigin }
  }

  private promptUser(pending: PendingPasskey): Promise<PasskeyBridgeOutcome> {
    if (this.gate.busy) {
      return Promise.resolve({
        kind: "error",
        name: "NotAllowedError",
        message: "A passkey request is already pending.",
      })
    }
    return this.gate.ask(pending)
  }
}
