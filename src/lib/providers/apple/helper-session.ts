import { diagnostics } from "@/lib/diagnostics"
import { isRecord } from "@/lib/guards"
import { serialQueue } from "@/lib/serial-queue"
import { traceStep } from "@/lib/trace-method"
import { VaultError } from "../types"
import { HelperCapabilities } from "./helper-capabilities"
import { querySummary } from "./helper-diagnostics"
import {
  checkHelper,
  type HelperCheck,
  type HelperMessage,
  HelperPort,
  type HelperPortEvents,
  type HelperProblem,
  helperProblemOf,
  isSetupProblem,
  payloadOf,
  type RequestOptions,
  SupersededError,
} from "./helper-port"
import {
  type Challenge,
  challengeRequest,
  checkProofReply,
  proofRequest,
  readChallenge,
  SRP_WITH_RFC_VERIFICATION,
} from "./pairing"
import {
  Action,
  Cmd,
  type HelperNotification,
  QUERY_IDS,
  type QueryCmd,
  QueryStatus,
  SecureSession,
} from "./protocol"
import { BinaryCodec, SrpClient } from "./srp"

/** How a query waits for its reply. */
type QueryOptions = Omit<RequestOptions, "tagged" | "stats" | "queryActivity">

/** Never pass a query, caller-selected names or field contents to diagnostics. */
function queryStats(
  request: { url?: string },
  body: object,
): RequestOptions["stats"] {
  const fields = isRecord(body) ? body : {}
  const stats: RequestOptions["stats"] = {
    hasUsername: ["USR", "NUSR", "username"].some((key) =>
      Object.hasOwn(fields, key),
    ),
    hasUrl:
      Object.hasOwn(request, "url") ||
      Object.hasOwn(fields, "URL") ||
      Object.hasOwn(fields, "NURL"),
  }
  const { ACT, frameURLs } = fields
  if (
    ACT === Action.Search ||
    ACT === Action.MaybeAdd ||
    ACT === Action.GhostSearch
  )
    stats.action = ACT
  if (Array.isArray(frameURLs)) stats.frames = frameURLs.length
  return stats
}

export type ApplePhase =
  | "disabled"
  /** The helper cannot be reached: not macOS, wrong extension ID, or the browser may not launch it. */
  | "unavailable"
  | "connecting"
  /** Connected to the helper without a session. */
  | "unpaired"
  /** The helper shows a code on the Mac and waits for it. */
  | "awaitingCode"
  | "paired"

export interface AppleState {
  phase: ApplePhase
  error?: string
  /** Why the helper is unavailable, when the browser says. */
  problem?: HelperProblem
}

/** Whether the helper cannot be reached until the one-time setup on the Mac is done. */
export function needsSetup(state: AppleState): boolean {
  return state.phase === "unavailable" && isSetupProblem(state.problem)
}

/** The parts of the helper port a session uses. */
type HelperConnection = Pick<
  HelperPort,
  "connected" | "connect" | "disconnect" | "post" | "request"
>

const HELLO_TIMEOUT_MS = 5000
const HANDSHAKE_TIMEOUT_MS = 30_000

/**
 * The connection to the system's PasswordManagerBrowserExtensionHelper and the paired session over
 * it. A session belongs to one helper process, so it lives only in memory and lasts while the
 * native port stays open; the open port in turn keeps the service worker alive. A new browser
 * session pairs again.
 */
export class HelperSession {
  private readonly port: HelperConnection
  private helperCapabilities: HelperCapabilities | null = null
  private session: SecureSession | null = null
  private pairing: (Challenge & { client: SrpClient }) | null = null
  private state: AppleState = { phase: "disabled" }
  private connecting: Promise<void> | null = null
  private readonly pairingSteps = serialQueue()
  private readonly listeners = new Set<(state: AppleState) => void>()
  private readonly notifications = new Set<
    (command: HelperNotification) => void
  >()

  constructor(
    openPort: (events: HelperPortEvents) => HelperConnection = (events) =>
      new HelperPort(events),
  ) {
    this.port = openPort({
      onNotification: (command) => {
        if (command === Cmd.PasswordsDisabled || command === Cmd.ReloginNeeded)
          this.dropSession(`The helper reported command ${command}`)
        for (const listener of this.notifications) listener(command)
      },
      onDisconnect: (reason) => {
        this.forgetHelper()
        if (this.state.phase !== "disabled")
          this.setState({
            phase: "unavailable",
            error: reason,
            problem: helperProblemOf(reason),
          })
      },
    })
  }

  onChange(listener: (state: AppleState) => void): void {
    this.listeners.add(listener)
  }

  /** Calls `listener` when the helper says the verification codes it offers have changed. */
  onCodesChanged(listener: () => void): void {
    this.onNotification((command) => {
      if (command === Cmd.OneTimeCodeAvailable) listener()
    })
  }

  /** Subscribe to the known event identifiers only, never to another caller's replies. */
  onNotification(listener: (command: HelperNotification) => void): () => void {
    this.notifications.add(listener)
    return () => {
      this.notifications.delete(listener)
    }
  }

  getState(): AppleState {
    return this.state
  }

  get enabled(): boolean {
    return this.state.phase !== "disabled"
  }

  /** What the connected helper can do; null while not connected. */
  get capabilities(): HelperCapabilities | null {
    return this.helperCapabilities
  }

  get paired(): boolean {
    return this.session !== null
  }

  /** Whether the browser reaches the helper now, checked apart from this session. */
  @traceStep("helper.checkSetup", {
    parent: 0,
    result: (check: HelperCheck) => ({ hasError: !check.reached }),
  })
  checkSetup(_parentId?: number): Promise<HelperCheck> {
    return checkHelper(HELLO_TIMEOUT_MS)
  }

  async setEnabled(enabled: boolean, parentId?: number): Promise<void> {
    if (!enabled) {
      this.port.disconnect()
      this.forgetHelper()
      this.setState({ phase: "disabled" })
      return
    }
    if (this.state.phase === "disabled") this.setState({ phase: "connecting" })
    await this.ensureConnected(parentId).catch(() => {})
  }

  ensureConnected(parentId?: number): Promise<void> {
    if (!this.enabled)
      return Promise.reject(
        new VaultError("Apple Passwords is turned off", "apple.disabled"),
      )
    if (this.port.connected && this.helperCapabilities) return Promise.resolve()
    this.connecting ??= this.connect(parentId).finally(() => {
      this.connecting = null
    })
    return this.connecting
  }

  @traceStep("helper.connect", { parent: 0 })
  private async connect(parentId?: number): Promise<void> {
    this.setState({ phase: "connecting" })
    try {
      this.port.connect()
      const hello = await this.port.request(
        { cmd: Cmd.Hello },
        { timeoutMs: HELLO_TIMEOUT_MS, parentId },
      )
      this.helperCapabilities = new HelperCapabilities(hello.capabilities)
    } catch (error) {
      this.port.disconnect()
      this.forgetHelper()
      this.setState({
        phase: "unavailable",
        error: errorText(error),
        problem: helperProblemOf(error),
      })
      throw new VaultError(
        "The Apple Passwords helper is not available",
        "apple.unavailable",
      )
    }
    this.session = null
    this.setState({ phase: "unpaired" })
  }

  private get codec(): BinaryCodec {
    return new BinaryCodec(this.helperCapabilities?.usesBase64 ?? false)
  }

  /**
   * Asks the helper to show a pairing code on the Mac. A helper process shows the same code for
   * every handshake, so asking again, as when the pairing page opens again, shows the code already
   * given; one the user just read stays valid. `restart` starts a new helper process for a new code.
   */
  @traceStep("helper.startPairing", { parent: 1 })
  startPairing(restart: boolean, parentId?: number): Promise<void> {
    return this.pairingSteps(async () => {
      if (this.state.phase === "paired" && this.session) return
      if (restart) this.endHelperProcess()
      await this.ensureConnected(parentId)
      const version = this.helperCapabilities?.sessionVersion
      if (version !== undefined && version !== SRP_WITH_RFC_VERIFICATION) {
        throw new VaultError(
          `Unsupported helper session version ${version}`,
          "apple.unsupported",
        )
      }
      this.session = null
      this.pairing = null
      if (diagnostics.tracing)
        diagnostics.log("apple.challenge", { parentId, restart })
      const client = new SrpClient(this.codec)
      const reply = await this.port.request(
        { cmd: Cmd.Handshake, msg: challengeRequest(client) },
        { timeoutMs: HANDSHAKE_TIMEOUT_MS, parentId },
      )
      let challenge: Challenge
      try {
        challenge = readChallenge(client, payloadOf(reply))
      } catch (error) {
        throw pairingError(error)
      }
      this.pairing = { client, ...challenge }
      this.setState({ phase: "awaitingCode" })
    })
  }

  /** Completes pairing with the six-digit code. A wrong code ends this attempt; the user starts a new one. */
  @traceStep("helper.submitCode", { parent: 1 })
  submitCode(code: string, parentId?: number): Promise<void> {
    return this.pairingSteps(async () => {
      const pairing = this.pairing
      if (!pairing)
        throw new VaultError("No pairing in progress", "apple.noPairing")
      this.pairing = null
      const { client } = pairing
      try {
        if (diagnostics.tracing) diagnostics.log("apple.verify", { parentId })
        const result = await client.computeProof(
          pairing.salt,
          pairing.serverPublicKey,
          code,
        )
        const reply = await this.port.request(
          { cmd: Cmd.Handshake, msg: proofRequest(client, result.proof) },
          { timeoutMs: HANDSHAKE_TIMEOUT_MS, parentId },
        )
        checkProofReply(client, payloadOf(reply), result)
        this.session = await SecureSession.create(
          client.username,
          client.codec,
          result.sessionKey,
        )
        this.setState({ phase: "paired" })
      } catch (error) {
        if (this.port.connected)
          this.setState({ phase: "unpaired", error: errorText(error) })
        throw pairingError(error)
      }
    })
  }

  /**
   * Ends a pairing that waits for its code, as when the view that asked for the code closes. The
   * Mac then closes the window that shows the code; asking again shows it again. This waits for
   * pairing requests already made, then asks `stillWanted` again, since a view may have opened
   * meanwhile.
   */
  cancelPairing(stillWanted: () => boolean = () => false): Promise<void> {
    return this.pairingSteps(async () => {
      const waitingForCode =
        this.state.phase === "awaitingCode" && this.pairing !== null
      if (!waitingForCode || !this.port.connected || stillWanted()) return
      this.port.post({ cmd: Cmd.DidCancelPINPairing })
      this.pairing = null
      this.setState({ phase: "unpaired" })
    })
  }

  /** Ends the session and the helper process, so pairing again shows a new code. */
  lock(): void {
    this.endHelperProcess()
    const { phase } = this.state
    if (phase !== "disabled" && phase !== "unavailable")
      this.setState({ phase: "unpaired" })
  }

  /** Sends a message that has no reply, such as one that opens the Passwords app. */
  post(message: HelperMessage): void {
    this.port.post(message)
  }

  /** Sends a plain request, one that needs no pairing, and waits for its reply. */
  async ask(
    message: HelperMessage,
    options: QueryOptions,
  ): Promise<HelperMessage> {
    await this.ensureConnected(options.parentId)
    return this.port.request(message, { ...options, tagged: true })
  }

  /** Send the specified query and return its decoded body, including non-success statuses. */
  async exchange(
    { qid, ...request }: { cmd: number; qid: string; url?: string },
    body: object,
    options: QueryOptions,
  ): Promise<Record<string, unknown>> {
    await this.ensureConnected(options.parentId)
    const session = this.session
    if (!session)
      throw new VaultError("Apple Passwords needs pairing", "locked")
    const smsg = await session.seal(body)
    const payload = JSON.stringify({ QID: qid, SMSG: smsg })
    let reply: HelperMessage
    const wait: RequestOptions = { ...options, tagged: true }
    try {
      if (diagnostics.enabled) {
        wait.stats = queryStats(request, body)
        wait.queryActivity = {}
      }
      reply = await this.port.request({ ...request, payload }, wait)
    } catch (error) {
      if (error instanceof SupersededError)
        throw new VaultError("Replaced by a newer request", "cancelled")
      throw error
    }
    let decoded: Record<string, unknown>
    try {
      decoded = await session.open(payloadOf(reply).SMSG)
    } catch {
      wait.queryActivity?.finish?.()
      if (this.session === session)
        this.dropSession("The helper no longer accepts this session")
      throw new VaultError("Apple Passwords needs pairing", "locked")
    }
    if (wait.queryActivity?.finish) {
      const status =
        typeof decoded.STATUS === "number" ? decoded.STATUS : undefined
      wait.queryActivity.finish(status, (trace) =>
        querySummary(
          request.cmd,
          decoded,
          trace,
          options.includeLoginLabels ? request.url : undefined,
        ),
      )
    }
    if (
      decoded.STATUS === QueryStatus.InvalidSession &&
      this.session === session
    )
      this.dropSession("The helper ended the session")
    return decoded
  }

  /** Normal provider callers expect only a successful reply or an empty listing. */
  async query(
    request: { cmd: QueryCmd; url?: string },
    body: object,
    options: QueryOptions,
  ): Promise<Record<string, unknown>> {
    const decoded = await this.exchange(
      { ...request, qid: QUERY_IDS[request.cmd] },
      body,
      options,
    )
    const status = decoded.STATUS
    if (status === QueryStatus.InvalidSession)
      throw new VaultError("Apple Passwords needs pairing", "locked")
    if (status !== QueryStatus.Success && status !== QueryStatus.NoResults)
      throw new VaultError(
        `Apple Passwords query failed with status ${String(status)}`,
        "apple.query",
      )
    return decoded
  }

  /** Disconnects from the helper, which ends its process; the next request starts a new one. */
  private endHelperProcess(): void {
    this.port.disconnect()
    this.forgetHelper()
  }

  /** Forgets what belonged to the helper process: its capabilities, session and pairing. */
  private forgetHelper(): void {
    this.helperCapabilities = null
    this.session = null
    this.pairing = null
  }

  private dropSession(reason: string): void {
    this.session = null
    if (this.port.connected) this.setState({ phase: "unpaired", error: reason })
  }

  private setState(state: AppleState): void {
    this.state = state
    for (const listener of this.listeners) listener(state)
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** A pairing step's failure with a code: a reply from the helper that cannot be read fails the pairing. */
function pairingError(error: unknown): VaultError {
  return error instanceof VaultError
    ? error
    : new VaultError(errorText(error), "apple.protocol")
}
