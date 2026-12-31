import { LockKeyholeIcon, RefreshCwIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { BrandIcon } from "@/components/keyward/brand-icon"
import { failureMessage } from "@/components/keyward/errors"
import { ActionForm, FormError } from "@/components/keyward/form-field"
import { Button, ToolButton } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { labels } from "./messages"
import { Notifications } from "./notifications"
import type { Protocol } from "./use-protocol"

function PairingCode({ pending, run }: Pick<Protocol, "pending" | "run">) {
  const text = labels()
  const [code, setCode] = useState("")
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus({ preventScroll: true })
  }, [])
  return (
    <ActionForm
      className="flex min-w-0 flex-wrap items-center gap-2"
      onSubmit={() => {
        if (pending || code.length !== 6) return
        void run({ kind: "submitCode", code })
        setCode("")
      }}
    >
      <Input
        ref={input}
        type="password"
        autoComplete="off"
        inputMode="numeric"
        aria-label={text.pin}
        placeholder={text.pin}
        value={code}
        disabled={!!pending}
        className="w-32 font-mono"
        onChange={(event) =>
          setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
        }
      />
      <Button type="submit" disabled={!!pending || code.length !== 6}>
        {text.submitCode}
      </Button>
      <Button
        type="button"
        variant="outline"
        disabled={!!pending}
        onClick={() => void run({ kind: "cancelPairing" })}
      >
        {text.cancelPairing}
      </Button>
    </ActionForm>
  )
}

export function Connection({ state, pending, run, entries }: Protocol) {
  const latest = entries[0]
  const pairingError =
    latest?.request.kind === "submitCode" && latest.status === "error"
      ? failureMessage(latest.error.code ?? null)
      : null
  const text = labels()
  const phase = state?.phase ?? "checking"
  const busy = !!pending || phase === "connecting" || phase === "checking"
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 @max-[23rem]/page:gap-x-1 @min-[54rem]/page:justify-end">
      <div
        className={cn(
          "flex items-center gap-2 text-sm font-semibold @max-[23rem]/page:text-[13px]",
          phase !== "unpaired" && "@max-[26rem]/page:hidden",
        )}
      >
        <BrandIcon kind="apple" className="size-5 @max-[23rem]/page:hidden" />
        Apple Passwords
      </div>
      {phase === "unpaired" ? (
        pairingError && <FormError>{pairingError}</FormError>
      ) : (
        <div
          role="status"
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 text-xs font-medium @min-[54rem]/page:flex-initial",
            phase === "paired" && "text-success",
            phase === "unavailable" && "text-destructive",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "size-2 shrink-0 rounded-full bg-muted-foreground",
              phase === "paired" && "bg-success",
              phase === "awaitingCode" && "bg-amber-500",
              phase === "unavailable" && "bg-destructive",
            )}
          />
          <div className="min-w-0 [overflow-wrap:anywhere]">
            {text[phase]}
            {phase === "unavailable" && state?.error && (
              <span className="block text-xs text-muted-foreground">
                {state.error}
              </span>
            )}
          </div>
        </div>
      )}
      {phase === "awaitingCode" && <PairingCode run={run} pending={pending} />}
      <div className="flex shrink-0 items-center gap-1 @max-[54rem]/page:ml-auto">
        {phase === "unpaired" && (
          <Button
            disabled={busy}
            onClick={() => void run({ kind: "startPairing" })}
          >
            {text.startPairing}
          </Button>
        )}
        {phase === "paired" && (
          <Button
            disabled={busy}
            variant="outline"
            onClick={() => void run({ kind: "lock" })}
          >
            <LockKeyholeIcon />
            {text.lock}
          </Button>
        )}
        <Notifications />
        <ToolButton
          actionLabel={text.refresh}
          size="icon"
          disabled={busy}
          onClick={() => void run({ kind: "refresh" })}
        >
          <RefreshCwIcon
            className={cn(
              "text-muted-foreground",
              pending === "refresh" && "animate-spin",
            )}
          />
        </ToolButton>
      </div>
    </div>
  )
}
