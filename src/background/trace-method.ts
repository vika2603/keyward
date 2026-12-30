import type {
  Activity,
  ActivityStats,
  Diagnostics,
  LogEntry,
  LookupTrace,
} from "@/lib/diagnostics"
import { errorCode } from "./error-code"

export interface MethodTrace<Args, Value> {
  journal: Diagnostics
  activity: Omit<Activity, "operation"> & { operation?: string }
  withTrace(trace: LookupTrace): Args
  summarize(
    value: Value,
    stats: ActivityStats,
  ): Pick<LogEntry, "result" | "matchedLogins">
}

/** Each invocation owns its span and counters. Only explicitly projected fields reach the journal. */
export function instrument<This, Args extends unknown[], Value>(
  observe: (this: This, ...args: Args) => MethodTrace<Args, Value>,
) {
  type Method = (this: This, ...args: Args) => Promise<Value>

  return function decorate(
    _target: This,
    key: string | symbol,
    descriptor: TypedPropertyDescriptor<Method>,
  ) {
    const method = descriptor.value
    if (!method) throw new TypeError("A trace requires an asynchronous method")
    descriptor.value = function (...args) {
      const call = observe.apply(this, args)
      return call.journal.withSpan(
        { operation: String(key), ...call.activity },
        (trace) => method.apply(this, trace ? call.withTrace(trace) : args),
        call.summarize,
        errorCode,
      )
    }
  }
}
