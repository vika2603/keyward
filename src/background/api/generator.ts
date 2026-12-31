import type { ForwardingService } from "@/lib/email-forwarding"
import type { GeneratorKind } from "@/lib/generator"
import type { ApiCall } from "@/lib/messaging"

export interface HistoryEntry {
  id: string
  value: string
  kind: GeneratorKind
  host: string | null
  at: number
}

/** An entry as versions that kept only passwords store and send it: named `password`, with no kind. */
type EarlierHistoryEntry = Omit<HistoryEntry, "value" | "kind"> & {
  value?: string
  password?: string
  kind?: GeneratorKind
}

/** An entry of any version, as the current one reads it. */
export function historyEntryOf({
  password,
  ...entry
}: EarlierHistoryEntry): HistoryEntry {
  return {
    ...entry,
    value: entry.value ?? password ?? "",
    kind: entry.kind ?? "password",
  }
}

export type GeneratorApi = {
  "generator.forwardingStatus": ApiCall<null, ForwardingService[]>
  /** Creates a forwarded email alias via the user's configured forwarding service API. */
  "generator.forwardedEmail": ApiCall<
    { service: ForwardingService },
    { alias: string }
  >
  "generator.copy": ApiCall<{ password: string }>
  /**
   * A value the generator view shows. It enters the history at once, or with `settle` once no other
   * value of its kind follows it for a moment, as while an option changes.
   */
  "generator.shown": ApiCall<{
    value: string
    kind: GeneratorKind
    settle?: boolean
  }>
  /** Keeps a password generated in the add view in the history; the popup may close before it is saved. */
  "generator.record": ApiCall<{ password: string; site: string }>
  "generator.host": ApiCall<null, string | null>
  "history.list": ApiCall<null, HistoryEntry[]>
  "history.copy": ApiCall<{ id: string }>
  "history.clear": ApiCall
}
