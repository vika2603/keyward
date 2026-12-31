import { useCallback, useEffect, useRef, useState } from "react"
import { onVaultsChanged } from "@/background/api"
import type {
  DebugApi,
  ProtocolRequest,
  SessionRequest,
} from "@/background/api/debug"
import { notify, notifyError } from "@/components/keyward/notify"
import { createRequestClient, RequestError } from "@/lib/messaging"
import { onVaultLock } from "@/lib/popup-session"
import type { AppleState } from "@/lib/providers/apple/helper-session"
import { APPLE_VAULT_ID } from "@/lib/providers/apple/vault-id"
import { labels } from "./messages"

type Request = ProtocolRequest | SessionRequest
type Outcome =
  | { status: "running" }
  | { status: "success"; response: unknown }
  | { status: "sent" | "cancelled" }
  | { status: "error"; error: { message: string; code?: string } }

export type Entry = {
  id: string
  sequence: number
  startedAt: number
  request: Request
  durationMs?: number
} & Outcome

const callDebug = createRequestClient<DebugApi>()

function failure(error: unknown): Outcome {
  if (error instanceof RequestError && error.code === "cancelled")
    return { status: "cancelled" }
  return {
    status: "error",
    error: {
      message: error instanceof Error ? error.message : String(error),
      code: error instanceof RequestError ? error.code : undefined,
    },
  }
}

export function useProtocol() {
  const [state, setState] = useState<AppleState | null>(null)
  const [entries, setEntries] = useState<Entry[]>([])
  const [editorKey, setEditorKey] = useState(0)
  const [pending, setPending] = useState<Request["kind"] | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const active = useRef<Entry | null>(null)
  const revision = useRef(0)
  const sequence = useRef(0)

  // Session state has its own channel. An arbitrary reply may itself contain a phase field.
  const inspect = useCallback(async () => {
    const version = ++revision.current
    try {
      const next = await callDebug("options.appleSession", { kind: "state" })
      if (revision.current === version) setState(next)
    } catch (error) {
      if (revision.current === version)
        setState({ phase: "unavailable", error: String(error) })
    }
  }, [])

  useEffect(() => {
    const refresh = () => {
      if (!document.hidden && !active.current) void inspect()
    }
    refresh()
    // A lock in another window must also discard hidden drafts and paired replies.
    const stopLockWatch = onVaultLock((vaultId) => {
      if (vaultId !== APPLE_VAULT_ID) return
      setEditorKey((key) => key + 1)
      setEntries((current) =>
        current[0]?.request.kind === "lock" ? current : [],
      )
      void inspect()
    })
    const stopRefresh = onVaultsChanged(refresh, "settings")
    window.addEventListener("focus", refresh)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      revision.current++
      stopLockWatch()
      stopRefresh()
      window.removeEventListener("focus", refresh)
      document.removeEventListener("visibilitychange", refresh)
      const entry = active.current
      if (entry && canCancel(entry.request.kind))
        void callDebug("options.cancelAppleProtocol", {
          requestId: entry.id,
        }).catch(() => {})
      active.current = null
    }
  }, [inspect])

  // An in-progress connection may finish without changing which vaults are unlocked.
  useEffect(() => {
    if (state?.phase !== "connecting" || pending) return
    const timer = window.setTimeout(inspect, 500)
    return () => clearTimeout(timer)
  }, [state, pending, inspect])

  const run = async (request: Request) => {
    if (active.current) return
    revision.current++
    const id = crypto.randomUUID()
    const entry: Entry = {
      id,
      sequence: ++sequence.current,
      startedAt: Date.now(),
      request:
        request.kind === "submitCode"
          ? { kind: "submitCode", code: "••••••" }
          : request,
      status: "running",
    }
    active.current = entry
    setPending(request.kind)
    setEntries((current) =>
      request.kind === "lock" ? [entry] : [entry, ...current].slice(0, 20),
    )
    const start = performance.now()
    let result: Outcome
    try {
      if ("cmd" in request) {
        const response = await callDebug("options.appleProtocol", {
          ...request,
          requestId: id,
        })
        result =
          request.kind === "rawPost"
            ? { status: "sent" }
            : { status: "success", response }
      } else {
        const response = await callDebug("options.appleSession", request)
        setState(response)
        result = { status: "success", response }
      }
    } catch (error) {
      result = failure(error)
      if (!("cmd" in request) && request.kind !== "submitCode")
        notifyError(error)
    }
    if (active.current !== entry) return
    const durationMs = Math.round(performance.now() - start)
    setEntries((current) =>
      current.map((item) =>
        item.id === id ? { ...entry, ...result, durationMs } : item,
      ),
    )
    active.current = null
    setPending(null)
    setCancelling(false)
    if ("cmd" in request || result.status === "error") void inspect()
  }

  const cancel = async () => {
    const entry = active.current
    if (!entry || !canCancel(entry.request.kind) || cancelling) return
    setCancelling(true)
    try {
      if (
        !(await callDebug("options.cancelAppleProtocol", {
          requestId: entry.id,
        })) &&
        active.current === entry
      ) {
        setCancelling(false)
        notify(labels().cancelFailed)
      }
    } catch (error) {
      if (active.current === entry) {
        setCancelling(false)
        notifyError(error)
      }
    }
  }

  return {
    state,
    editorKey,
    pending,
    entries,
    run,
    cancel,
    cancelling,
    clear: () => setEntries([]),
  }
}

export function canCancel(kind: Request["kind"] | null) {
  return kind === "rawQuery" || kind === "rawPlain"
}

export type Protocol = ReturnType<typeof useProtocol>
