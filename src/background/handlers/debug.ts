import { isRecord } from "@/lib/guards"
import type { Handlers, Sender } from "@/lib/messaging"
import type { HelperSession } from "@/lib/providers/apple/helper-session"
import { VaultError } from "@/lib/providers/types"
import type { DebugApi } from "../api/debug"
import { optionsOnly } from "./senders"
import { requireText } from "./validation"

type DebugSession = Pick<
  HelperSession,
  | "getState"
  | "ensureConnected"
  | "startPairing"
  | "submitCode"
  | "lock"
  | "cancelPairing"
  | "ask"
  | "post"
  | "exchange"
>

function command(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new VaultError("Invalid command", "invalidInput")
  return value
}

function messageFields(value: unknown) {
  if (!isRecord(value)) throw new VaultError("Invalid message", "invalidInput")
  return value
}

function requestKey(sender: Sender, requestId: unknown) {
  const id = requireText(requestId, "requestId", 128)
  if (!id) throw new VaultError("Missing request ID", "invalidInput")
  return `${sender.documentId ?? sender.tab?.id}:${id}`
}

class DebugProtocol {
  private readonly pending = new Map<string, AbortController>()

  constructor(private readonly helper: DebugSession) {}

  async session(request: Record<string, unknown>) {
    const { helper } = this
    switch (request.kind) {
      case "state":
        break
      case "refresh":
        if (helper.getState().phase !== "disabled")
          await helper.ensureConnected()
        break
      case "startPairing":
        await helper.startPairing(false)
        break
      case "cancelPairing":
        await helper.cancelPairing()
        break
      case "submitCode": {
        const code = requireText(request.code, "code", 6)
        if (!/^\d{6}$/.test(code))
          throw new VaultError("Invalid pairing code", "invalidInput")
        await helper.submitCode(code)
        break
      }
      case "lock":
        helper.lock()
        break
      default:
        throw new VaultError("Unknown session action", "invalidInput")
    }
    return helper.getState()
  }

  cancel(sender: Sender, requestId: unknown) {
    const controller = this.pending.get(requestKey(sender, requestId))
    if (!controller || controller.signal.aborted) return false
    controller.abort(new VaultError("Request cancelled", "cancelled"))
    return true
  }

  async send(request: Record<string, unknown>, sender: Sender) {
    const { kind, timeoutMs, replyCmd } = request
    const cmd = command(request.cmd)
    if (kind === "rawPost") {
      const fields = messageFields(request.message)
      await this.helper.ensureConnected()
      this.helper.post({ ...fields, cmd })
      return null
    }
    if (kind !== "rawPlain" && kind !== "rawQuery")
      throw new VaultError("Unknown transport", "invalidInput")
    if (
      typeof timeoutMs !== "number" ||
      !Number.isInteger(timeoutMs) ||
      timeoutMs <= 0 ||
      timeoutMs > 2147483647
    )
      throw new VaultError("Invalid timeout", "invalidInput")

    const key = requestKey(sender, request.requestId)
    if (this.pending.has(key))
      throw new VaultError("Duplicate request ID", "invalidInput")
    const controller = new AbortController()
    const options = {
      timeoutMs,
      ...(sender.activityId !== undefined && { parentId: sender.activityId }),
      ...(replyCmd === undefined ? {} : { replyCmd: command(replyCmd) }),
      signal: controller.signal,
    }
    // Reserve the ID before connection or encryption starts, until the helper settles.
    this.pending.set(key, controller)
    try {
      if (kind === "rawPlain") {
        const fields = messageFields(request.message)
        return await this.helper.ask({ ...fields, cmd }, options)
      }

      const qid = requireText(request.qid, "qid", 256)
      if (!qid.trim() || !isRecord(request.body))
        throw new VaultError("Invalid query", "invalidInput")
      const url =
        request.url === undefined
          ? undefined
          : requireText(request.url, "url", 4096)
      return await this.helper.exchange(
        { cmd, qid, ...(url === undefined ? {} : { url }) },
        request.body,
        options,
      )
    } finally {
      this.pending.delete(key)
    }
  }
}

/** Only the options page in a debug build has access to the session transport. */
export function debugHandlers(helper: DebugSession): Handlers<DebugApi> {
  const protocol = new DebugProtocol(helper)
  return {
    "options.appleSession": optionsOnly((request) => protocol.session(request)),
    "options.cancelAppleProtocol": optionsOnly(({ requestId }, sender) =>
      protocol.cancel(sender, requestId),
    ),
    "options.appleProtocol": optionsOnly((request, sender) =>
      protocol.send(request, sender),
    ),
  }
}
