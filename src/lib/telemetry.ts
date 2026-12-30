import { ROOT_CONTEXT, type Span, TraceFlags, trace } from "@opentelemetry/api"
import { wrapTracer } from "@opentelemetry/api/experimental"
import { TracerProvider } from "@opentelemetry/sdk-trace"

type End = (durationMs: number) => void
const completions = new WeakMap<object, End>()

/** Private to this worker. No global registration, auto-instrumentation or network exporter. */
function createTracer() {
  const provider = new TracerProvider({
    spanProcessors: [
      {
        onStart() {},
        onEnd(span) {
          const finish = completions.get(span)
          if (!finish) return
          completions.delete(span)
          const [seconds, nanos] = span.duration
          finish(Math.round((seconds * 1000 + nanos / 1e6) * 100) / 100)
        },
        async forceFlush() {},
        async shutdown() {},
      },
    ],
  })
  return wrapTracer(provider.getTracer("keyward"))
}
let instance: ReturnType<typeof createTracer> | undefined
export function localTracer() {
  instance ??= createTracer()
  return instance
}

export function onSpanEnd(span: Span, finish: End) {
  completions.set(span, finish)
}

/** MV3 has no Node AsyncLocalStorage. An explicit parent survives awaits and concurrent requests. */
export function parentContext(parent?: { traceId?: string; spanId?: string }) {
  if (!parent?.traceId || !parent.spanId) return ROOT_CONTEXT
  return trace.setSpanContext(ROOT_CONTEXT, {
    traceId: parent.traceId,
    spanId: parent.spanId,
    traceFlags: TraceFlags.SAMPLED,
  })
}
