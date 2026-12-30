import {
  type Activity,
  type ActivityStats,
  type Diagnostics,
  diagnostics,
  type LookupTrace,
  type Summary,
} from "@/lib/diagnostics"
import { errorCode } from "./error-code"

/** Arguments and return values are private unless a projection explicitly selects fields. */
export interface MethodTrace<Args extends unknown[], Value> {
  activity: Activity
  withTrace?(trace: LookupTrace): Args
  summarize?(value: Value, stats: ActivityStats): Summary
  failure?: Parameters<Diagnostics["withSpan"]>[3]
}

type AsyncMethod<This, Args extends unknown[], Value> = (
  this: This,
  ...args: Args
) => Promise<Value>

type Describe<This, Args extends unknown[], Value> = (
  this: This,
  ...args: Args
) => MethodTrace<Args, Value> | undefined

/** Shared by methods and functions. OpenTelemetry handles timing and promise settlement. */
export function traced<This, Args extends unknown[], Value>(
  method: AsyncMethod<This, Args, Value>,
  describe: NoInfer<Describe<This, Args, Value>>,
  journalOf: (receiver: This) => Diagnostics = () => diagnostics,
): AsyncMethod<This, Args, Value> {
  return function (...args) {
    let journal: Diagnostics
    let call: MethodTrace<Args, Value> | undefined
    try {
      journal = journalOf(this)
      if (journal.enabled) call = describe.apply(this, args)
    } catch {
      // A projection failure must not suppress or retry the business operation.
      return method.apply(this, args)
    }
    if (!call) return method.apply(this, args)
    const { activity, withTrace, summarize, failure } = call
    return journal.withSpan(
      activity,
      (trace) => {
        let input = args
        if (trace && withTrace) {
          try {
            input = withTrace(trace)
          } catch {
            // Keep the original arguments. Never retry the method itself.
          }
        }
        return method.apply(this, input)
      },
      summarize,
      failure ?? errorCode,
    )
  }
}

/** WXT lowers TypeScript method decorators using the descriptor API. */
export function instrument<This, Args extends unknown[], Value>(
  describe: Describe<This, Args, Value>,
  journalOf?: (receiver: This) => Diagnostics,
) {
  return (
    _target: This,
    _key: string | symbol,
    descriptor: TypedPropertyDescriptor<AsyncMethod<This, Args, Value>>,
  ) => {
    if (descriptor.value)
      descriptor.value = traced(descriptor.value, describe, journalOf)
  }
}
