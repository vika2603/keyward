import type { ApiCall } from "@/lib/messaging"
import type { AppleState } from "@/lib/providers/apple/helper-session"

export const HELPER_NOTIFICATIONS_PORT = "debug.helper-notifications"

export type SessionRequest =
  | { kind: "state" | "refresh" | "startPairing" | "cancelPairing" | "lock" }
  | { kind: "submitCode"; code: string }

type WaitOptions = { timeoutMs: number; replyCmd?: number }

export type ProtocolRequest =
  | ({
      kind: "rawPlain"
      cmd: number
      message: Record<string, unknown>
    } & WaitOptions)
  | ({
      kind: "rawQuery"
      cmd: number
      qid: string
      url?: string
      body: Record<string, unknown>
    } & WaitOptions)
  | { kind: "rawPost"; cmd: number; message: Record<string, unknown> }

export type DebugApi = {
  "options.appleSession": ApiCall<SessionRequest, AppleState>
  "options.appleProtocol": ApiCall<
    ProtocolRequest & { requestId: string },
    Record<string, unknown> | null
  >
  "options.cancelAppleProtocol": ApiCall<{ requestId: string }, boolean>
}
