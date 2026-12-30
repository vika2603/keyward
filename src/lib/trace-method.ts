import {
  type Activity,
  type ActivityStats,
  activityCounts,
  type Diagnostics,
  diagnostics,
  type LookupTrace,
  type Summary,
} from "@/lib/diagnostics"
import { TRACE_STEPS, type TraceStep } from "./activity-log"
import { errorCode } from "./error-code"

/** Keep optional tracing metadata out of provider argument lists when there is no parent. */
export function parentArg(id?: number): [] | [number] {
  return id === undefined ? [] : [id]
}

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

// An edited signature must never cause tracing to overwrite a business argument.
type ParentSlot<Args extends unknown[]> =
  Required<Args> extends [...infer Before, number]
    ? Before["length"] extends Args["length"]
      ? Before["length"]
      : never
    : never

/**
 * Internal TRACE spans. The zero-based slot must be an optional numeric parameter.
 * Pass a new ID only in that slot, never in a network payload, an options object
 * shared by concurrent calls, or a mutable property of the provider.
 */
export function traceStep<
  const Step extends TraceStep,
  const Slot extends number,
  Value = unknown,
>(
  operation: Step,
  {
    parent,
    result,
  }: {
    parent: Slot
    result?: (value: Value) => ActivityStats
  },
) {
  return <
    This,
    Args extends unknown[] & Partial<Record<Slot, number>>,
    Output extends Value,
  >(
    target: This,
    key: Step extends `${string}.${infer Method}` ? Method : never,
    descriptor: TypedPropertyDescriptor<AsyncMethod<This, Args, Output>> &
      (Slot extends ParentSlot<Args> ? unknown : never),
  ) =>
    instrument<This, Args, Output>((...args) => {
      if (!diagnostics.tracing) return
      return {
        activity: {
          channel: "worker",
          source: TRACE_STEPS[operation].source,
          operation,
          parentId: args[parent],
        },
        withTrace: ({ id }) => {
          // The rest tuple belongs only to this invocation.
          return Object.assign(args, { [parent]: id })
        },
        summarize:
          result &&
          ((value) => {
            if (!diagnostics.tracing) return {}
            const stats = activityCounts(result(value))
            if (stats.cancelled) return { status: "cancelled", result: stats }
            if (stats.hasError || stats.failed)
              return { status: "error", result: stats }
            return { result: stats }
          }),
      }
    })(target, key, descriptor)
}
