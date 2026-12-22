import type { ForwardingService } from "@/lib/email-forwarding"
import type { GeneratorKind } from "@/lib/generator"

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
  "generator.forwardingStatus": {
    payload: null
    result: ForwardingService[]
  }
  /** Creates a forwarded email alias via the user's configured forwarding service API. */
  "generator.forwardedEmail": {
    payload: { service: ForwardingService }
    result: { alias: string }
  }
  "generator.copy": { payload: { password: string }; result: null }
  /**
   * A value the generator view shows. It enters the history at once, or with `settle` once no other
   * value of its kind follows it for a moment, as while an option changes.
   */
  "generator.shown": {
    payload: { value: string; kind: GeneratorKind; settle?: boolean }
    result: null
  }
  /** Keeps a password generated in the add view in the history; the popup may close before it is saved. */
  "generator.record": {
    payload: { password: string; site: string }
    result: null
  }
  "generator.host": { payload: null; result: string | null }
  "history.list": { payload: null; result: HistoryEntry[] }
  "history.copy": { payload: { id: string }; result: null }
  "history.clear": { payload: null; result: null }
}
