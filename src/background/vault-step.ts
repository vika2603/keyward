import type { VaultStep } from "@/lib/activity-log"
import {
  type ActivityStats,
  diagnostics,
  type LookupTrace,
} from "@/lib/diagnostics"
import { isRecord } from "@/lib/guards"
import type { VaultProvider } from "@/lib/providers/types"
import { errorCode } from "./error-code"

/** Project only availability and counts, even when a provider returns additional fields. */
function readStats(
  operation: VaultStep,
  value: unknown,
): ActivityStats | undefined {
  if (operation === "vault.readUsername") return { hasUsername: !!value }
  if (!isRecord(value)) return
  if (operation === "vault.readCredential")
    return {
      hasUsername: !!value.username,
      hasPassword: !!value.password,
      customFields: Array.isArray(value.fields) ? value.fields.length : 0,
    }
  if (operation === "vault.readCode") return { hasCode: !!value.code }
  if (operation === "vault.updateLogin")
    return { confirmed: value.confirmed === true }
  return undefined
}

export function vaultStep<T>(
  operation: VaultStep,
  provider: VaultProvider,
  parentId: number | undefined,
  run: (...trace: [] | [LookupTrace]) => Promise<T>,
): Promise<T> {
  if (!diagnostics.enabled) return run()
  const tracing = diagnostics.tracing
  return diagnostics.withSpan(
    { channel: "worker", source: provider.kind, operation, parentId },
    (trace) =>
      trace?.detail && provider.kind === "apple" ? run(trace) : run(),
    (value) =>
      tracing && diagnostics.tracing
        ? { result: readStats(operation, value) }
        : {},
    errorCode,
  )
}
