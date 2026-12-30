import { storage } from "wxt/utils/storage"
import type { PasskeyAssertionRequest } from "@/lib/passkeys/passkey-assertion"
import { traceStep } from "@/lib/trace-method"
import { VaultError } from "../types"
import { deviceIdentifier } from "./account-store"
import { BitwardenApi, type Device } from "./api"
import {
  completeSecondStep,
  type PendingLogin,
  type SecondStepMethod,
  type SignedIn,
  securityKeyChallenge,
  signIn,
} from "./auth"
import type { VaultCrypto } from "./crypto"
import {
  type PasskeyAttempt,
  type PasskeyRequest,
  passkeyRequestOf,
  signInWithPasskey,
} from "./passkey-login"
import { securityKeyRequestOf } from "./security-key"
import { type CustomEndpoints, serverUrls, webVaultUrl } from "./server"

/** What a page needs to ask the browser for a sign-in passkey, and the token the server checks it with. */
export interface PasskeyChallenge {
  token: string
  request: PasskeyRequest
}

/** What the web vault page asks the browser for when a passkey or security key is the second step. */
export interface SecurityKeyChallenge {
  webVault: string
  request: PasskeyAssertionRequest
}

export interface PendingSignInView {
  server: string
  endpoints?: CustomEndpoints
  email: string
  methods: SecondStepMethod[]
}

export type SignInOutcome =
  | { kind: "signedIn"; accountId: string }
  | { kind: "secondStep"; pending: PendingSignInView }

/** A sign-in waiting for its second step; kept in storage.session so the popup can close meanwhile. */
interface PendingSignIn {
  server: string
  endpoints?: CustomEndpoints
  login: PendingLogin
}

const pendingItem = storage.defineItem<PendingSignIn>(
  "session:bitwarden.pendingLogin",
)

function pendingView(pending: PendingSignIn): PendingSignInView {
  return {
    server: pending.server,
    endpoints: pending.endpoints,
    email: pending.login.email,
    methods: pending.login.methods,
  }
}

async function device(): Promise<Device> {
  return { identifier: await deviceIdentifier(), name: "chrome" }
}

/**
 * Signing in to an account: the master password, then a second step when the account has one.
 * `finish` stores the signed-in account and returns its ID.
 */
export class SignInFlow {
  constructor(
    private readonly loadCrypto: () => Promise<VaultCrypto>,
    private readonly finish: (
      server: string,
      endpoints: CustomEndpoints | undefined,
      signedIn: SignedIn,
      parentId?: number,
    ) => Promise<string>,
  ) {}

  /** Counts the sign-ins started and completed. */
  private turns = 0

  /**
   * A check for a sign-in that waits for the user or the server: it throws once another one has
   * started or completed since, whose second step the late one would otherwise discard.
   */
  overtakenCheck(): () => void {
    const turn = this.turns
    return () => {
      if (this.turns !== turn)
        throw new VaultError("Another sign-in took over", "cancelled")
    }
  }

  @traceStep("auth.signIn", {
    parent: 3,
    result: (outcome: SignInOutcome) => ({
      requiresSecondStep: outcome.kind === "secondStep",
    }),
  })
  async signIn(
    server: string,
    credentials: { email: string; password: string },
    endpoints?: CustomEndpoints,
    parentId?: number,
  ): Promise<SignInOutcome> {
    this.turns++
    const throwIfOvertaken = this.overtakenCheck()
    await pendingItem.removeValue()
    const step = await signIn(
      new BitwardenApi(serverUrls(server, endpoints), parentId),
      await this.loadCrypto(),
      await device(),
      credentials,
    )
    throwIfOvertaken()
    this.turns++
    if (step.kind === "secondStep") {
      const pending: PendingSignIn = { server, endpoints, login: step.pending }
      await pendingItem.setValue(pending)
      return { kind: "secondStep", pending: pendingView(pending) }
    }
    return {
      kind: "signedIn",
      accountId: await this.finish(server, endpoints, step.result, parentId),
    }
  }

  /** A challenge from the server for signing in with a passkey; the page asks the browser for it. */
  @traceStep("auth.passkeyChallenge", { parent: 2 })
  async passkeyChallenge(
    server: string,
    endpoints?: CustomEndpoints,
    parentId?: number,
  ): Promise<PasskeyChallenge> {
    const { options, token } = await new BitwardenApi(
      serverUrls(server, endpoints),
      parentId,
    ).passkeyAssertionOptions()
    return { token, request: passkeyRequestOf(options, webVaultUrl(server)) }
  }

  /** Signs in with the passkey assertion a page got for {@link passkeyChallenge}. */
  @traceStep("auth.signInWithPasskey", { parent: 3 })
  async signInWithPasskey(
    server: string,
    endpoints: CustomEndpoints | undefined,
    attempt: PasskeyAttempt,
    parentId?: number,
  ): Promise<string> {
    this.turns++
    const throwIfOvertaken = this.overtakenCheck()
    await pendingItem.removeValue()
    const signedIn = await signInWithPasskey(
      new BitwardenApi(serverUrls(server, endpoints), parentId),
      await this.loadCrypto(),
      await device(),
      attempt,
    )
    throwIfOvertaken()
    this.turns++
    return this.finish(server, endpoints, signedIn, parentId)
  }

  async pendingSignIn(): Promise<PendingSignInView | null> {
    const pending = await pendingItem.getValue()
    return pending ? pendingView(pending) : null
  }

  async cancelSignIn(): Promise<void> {
    await pendingItem.removeValue()
  }

  private async requirePending(): Promise<PendingSignIn> {
    const pending = await pendingItem.getValue()
    if (!pending)
      throw new VaultError(
        "No sign-in is waiting for a code",
        "bitwarden.noPendingSignIn",
      )
    return pending
  }

  @traceStep("auth.sendEmailCode", { parent: 0 })
  async sendEmailCode(parentId?: number): Promise<void> {
    const { server, endpoints, login } = await this.requirePending()
    await new BitwardenApi(
      serverUrls(server, endpoints),
      parentId,
    ).sendEmailCode(
      { email: login.email, passwordHash: login.passwordHash },
      await device(),
    )
  }

  /** A fresh challenge for the waiting sign-in, to complete its second step with a security key. */
  @traceStep("auth.securityKeyChallenge", { parent: 0 })
  async securityKeyChallenge(parentId?: number): Promise<SecurityKeyChallenge> {
    const pending = await this.requirePending()
    if (!pending.login.methods.includes("securityKey"))
      throw new VaultError("Unsupported method", "bitwarden.method")
    const options = await securityKeyChallenge(
      new BitwardenApi(serverUrls(pending.server, pending.endpoints), parentId),
      await device(),
      pending.login,
    )
    const webVault = webVaultUrl(pending.server)
    return { webVault, request: securityKeyRequestOf(options, webVault) }
  }

  @traceStep("auth.submitSecondStep", { parent: 2 })
  async submitSecondStep(
    method: SecondStepMethod,
    code: string,
    parentId?: number,
  ): Promise<string> {
    const pending = await this.requirePending()
    if (!pending.login.methods.includes(method))
      throw new VaultError("Unsupported method", "bitwarden.method")
    const signedIn = await completeSecondStep(
      new BitwardenApi(serverUrls(pending.server, pending.endpoints), parentId),
      await this.loadCrypto(),
      await device(),
      pending.login,
      method,
      code,
    )
    await pendingItem.removeValue()
    return this.finish(pending.server, pending.endpoints, signedIn, parentId)
  }
}
