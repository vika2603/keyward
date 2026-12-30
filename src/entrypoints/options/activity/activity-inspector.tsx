import {
  BracesIcon,
  ChevronUpIcon,
  CopyIcon,
  GitBranchIcon,
  GitCompareArrowsIcon,
  ListTreeIcon,
} from "lucide-react"
import { matchNames } from "@/components/keyward/match-names"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  knownMessage,
  knownStep,
  LOG_EVENTS,
  TRACE_STEPS,
} from "@/lib/activity-log"
import type { LogEntry } from "@/lib/diagnostics"
import { currentLanguage } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { FieldHelp } from "../field-help"
import { JsonCode } from "../json-code"
import { ActivityCompare } from "./activity-compare"
import { activityFieldHelp, activityLabels } from "./activity-labels"
import { activitySummary, logLevel } from "./activity-lines"

function definedFields(values: Record<string, unknown>) {
  return Object.entries(values).filter(([, value]) => value !== undefined)
}

/** Use the same fields for the row's disclosure and the inspector's layout. */
export function activityFields(entry: LogEntry, chain?: readonly LogEntry[]) {
  const { result, matchedLogins } = entry
  const count = result?.matches ?? result?.logins
  const extra = {
    ...(typeof result?.defaultMatch === "number" && {
      defaultMatchName: matchNames().find(
        ([type]) => type === result.defaultMatch,
      )?.[1],
    }),
    ...(matchedLogins &&
      typeof count === "number" &&
      count > matchedLogins.length && {
        omitted: count - matchedLogins.length,
      }),
  }
  const isEvent = entry.status === "event"
  const search = entry.operation === "vault.search"
  const parent = search
    ? chain?.find((item) => item.id === entry.parentId)
    : undefined
  const input = { ...entry.params }
  const outcome = { ...result }
  // Sender and delivery metadata describe the call, not its arguments.
  const context: Record<string, unknown> = {}
  if (entry.operation !== "options.appleProtocol") {
    context.url = input.url ?? outcome.url
    context.origin = input.origin
    delete input.url
    delete input.origin
    delete outcome.url
  }
  if (!context.url && !context.origin) context.host = entry.host
  context.isTopFrame = input.isTopFrame
  context.target = input.target
  delete input.isTopFrame
  delete input.target
  if (search) {
    context.query = parent?.params?.query
    context.scope = parent?.params?.scope
  }
  // The number of keys in a projected reply is available in JSON.
  delete outcome.fieldCount
  const inputs = definedFields({
    method: entry.method,
    cmd: entry.cmd,
    ...input,
  })
  const outputs = definedFields({
    httpStatus: entry.httpStatus,
    replyCmd: entry.replyCmd,
    error: entry.error,
    ...outcome,
    matchedLogins: entry.matchedLogins,
    ...extra,
  })
  const groups: {
    name: "context" | "input" | "outcome" | "event"
    items: [string, unknown][]
  }[] = [{ name: "context", items: definedFields(context) }]
  if (isEvent) groups.push({ name: "event", items: [...inputs, ...outputs] })
  else
    groups.push(
      { name: "input", items: inputs },
      { name: "outcome", items: outputs },
    )
  const visible = groups.filter((group) => group.items.length > 0)
  return { groups: visible, extra, hasFields: visible.length > 0 }
}

function Fields({
  title,
  items,
}: {
  title: string
  items: [string, unknown][]
}) {
  const text = activityLabels()
  return (
    <div className="grid min-w-0 gap-x-4 gap-y-1 px-4 py-2 @min-[32rem]/log:grid-cols-[6rem_minmax(0,1fr)]">
      <h4 className="text-xs font-medium leading-5 text-muted-foreground">
        {title}
      </h4>
      <dl className="flex min-w-0 flex-wrap items-baseline gap-x-5 gap-y-1 font-mono text-xs leading-5 [overflow-wrap:anywhere]">
        {items.map(([key, value]) => {
          const hint = value ? activityFieldHelp(key) : undefined
          let label = key
          let display: string | undefined
          if (key === "isTopFrame") {
            label = text.frame
            display = value ? text.topFrame : text.subframe
          } else if (key === "hasMenuToken") {
            label = text.menuToken
            display = value ? text.present : text.absent
          }
          return (
            <div
              key={key}
              className={cn(
                "flex min-w-0 max-w-full items-baseline gap-x-1.5",
                key === "matchedLogins" && "basis-full",
              )}
            >
              <dt
                className={cn(
                  "flex min-w-0 items-center text-muted-foreground",
                  hint && "font-semibold text-brand-ink",
                )}
              >
                <span>{label}</span>
                {hint && <FieldHelp name={key} hint={hint} />}
              </dt>
              <dd className="min-w-0 whitespace-pre-wrap">
                {display ??
                  (key === "matchedLogins" &&
                  Array.isArray(value) &&
                  value.length ? (
                    value.map(({ username, host }, index) => (
                      <div
                        // biome-ignore lint/suspicious/noArrayIndexKey: Immutable reply, duplicate usernames and sites are significant.
                        key={index}
                        className="flex flex-wrap gap-x-2"
                      >
                        <JsonCode value={username} />
                        <span className="text-muted-foreground">{host}</span>
                      </div>
                    ))
                  ) : (
                    <JsonCode value={value} />
                  ))}
              </dd>
            </div>
          )
        })}
      </dl>
    </div>
  )
}

function Steps({
  steps,
  showRelated,
}: {
  steps: readonly LogEntry[]
  showRelated: InspectorProps["showRelated"]
}) {
  const text = activityLabels()
  const [first] = steps
  return (
    <div className="grid min-w-0 gap-x-4 gap-y-1 px-4 py-2 @min-[32rem]/log:grid-cols-[6rem_minmax(0,1fr)]">
      <h4 className="text-xs font-medium leading-5 text-muted-foreground">
        {text.steps}
      </h4>
      <div className="min-w-0 max-h-40 overflow-y-auto">
        {steps.slice(0, 8).map((step) => {
          const level = logLevel(step)
          return (
            <button
              type="button"
              key={step.id}
              onClick={() => showRelated(step.id, step.id)}
              className="flex w-full min-w-0 flex-wrap items-baseline gap-x-2 rounded px-1 py-0.5 text-left font-mono text-xs leading-5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <span className="text-muted-foreground">#{step.id}</span>
              <span className="font-semibold [overflow-wrap:anywhere]">
                {step.operation}
              </span>
              <span
                className={cn(
                  "min-w-0 font-sans text-muted-foreground [overflow-wrap:anywhere]",
                  level === "ERROR" && "text-destructive",
                  level === "WARN" && "text-amber-700 dark:text-amber-400",
                )}
              >
                {activitySummary(step, currentLanguage())}
              </span>
              {step.durationMs !== undefined && (
                <span className="ml-auto text-muted-foreground">
                  {step.durationMs} ms
                </span>
              )}
            </button>
          )
        })}
        {steps.length > 8 && first && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => showRelated(first.id)}
          >
            {text.related} ({steps.length})
          </Button>
        )}
      </div>
    </div>
  )
}

export interface InspectorProps {
  entry: LogEntry
  chain?: readonly LogEntry[]
  inChain: boolean
  previous?: LogEntry
  finding?: LogEntry
  copyRow: () => void
  showRelated: (id: number, select?: number) => void
  toggle: () => void
}

export function ActivityInspector({
  fields,
  entry,
  chain,
  inChain,
  previous,
  finding,
  copyRow,
  showRelated,
  toggle,
}: InspectorProps & { fields: ReturnType<typeof activityFields> }) {
  const text = activityLabels()
  const trigger = "px-2 text-xs [&_svg]:size-3.5"
  const { groups, extra } = fields
  const steps = chain?.filter((item) => item.parentId === entry.id)
  const hasFields = fields.hasFields || !!steps?.length
  const location = __KEYWARD_DEBUG__ ? codeLocation(entry) : undefined
  const source = location && (
    <code className="block px-4 py-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
      src/{location}
    </code>
  )
  const json = (
    <pre className="px-4 py-3 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">
      <JsonCode
        value={{
          ...entry,
          startedAt: new Date(entry.startedAt).toISOString(),
          ...extra,
        }}
      />
    </pre>
  )
  if (!hasFields && !previous && (inChain || !chain?.length))
    return (
      <section aria-label={text.details} className="bg-muted/25">
        {source}
        {json}
      </section>
    )

  return (
    <section aria-label={text.details} className="min-w-0 border-b bg-muted/25">
      {source}
      <Tabs
        defaultValue={hasFields ? "fields" : "json"}
        className="gap-0"
        onKeyDown={(event) => {
          if (
            event.key === "Escape" &&
            !event.defaultPrevented &&
            !event.currentTarget.querySelector('[aria-expanded="true"]')
          ) {
            event.preventDefault()
            toggle()
          }
        }}
      >
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-1 border-y bg-card px-3 py-1.5">
          <TabsList aria-label={text.details} className="h-7">
            {hasFields && (
              <TabsTrigger className={trigger} value="fields">
                <ListTreeIcon />
                {text.fields}
              </TabsTrigger>
            )}
            <TabsTrigger className={trigger} value="json">
              <BracesIcon />
              JSON
            </TabsTrigger>
            {previous && (
              <TabsTrigger
                className={trigger}
                value="compare"
                aria-label={`${text.compare} #${previous.id}`}
              >
                <GitCompareArrowsIcon />
                <span className="@max-[32rem]/log:hidden">{text.compare}</span>#
                {previous.id}
              </TabsTrigger>
            )}
          </TabsList>
          <div className="ml-auto flex items-center gap-1 text-muted-foreground">
            {!inChain && chain?.[0] && (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => showRelated(entry.id, finding?.id)}
                aria-label={`${text.related} #${chain[0].id}`}
                title={text.related}
              >
                <GitBranchIcon />
                <span className="@max-[42rem]/log:hidden">{text.related}</span>#
                {chain[0].id}
              </Button>
            )}
            <Button
              size="xs"
              variant="ghost"
              onClick={copyRow}
              title={text.copyRow}
              aria-label={text.copyRow}
            >
              <CopyIcon />
              <span className="@max-[42rem]/log:hidden">{text.copyRow}</span>
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              onClick={toggle}
              aria-label={text.collapse}
              title={text.collapse}
            >
              <ChevronUpIcon />
            </Button>
          </div>
        </div>
        {hasFields && (
          <TabsContent value="fields">
            <div className="min-w-0 divide-y">
              {groups.map(({ name, items }) => (
                <Fields key={name} title={text[name]} items={items} />
              ))}
              {!!steps?.length && (
                <Steps steps={steps} showRelated={showRelated} />
              )}
            </div>
          </TabsContent>
        )}
        <TabsContent value="json">{json}</TabsContent>
        {previous && (
          <TabsContent value="compare">
            <ActivityCompare previous={previous} entry={entry} />
          </TabsContent>
        )}
      </Tabs>
    </section>
  )
}

/** Static call sites stay out of the journal and shared reports. */
function codeLocation({ operation, channel, source, result }: LogEntry) {
  if (knownMessage(operation)) return LOG_EVENTS[operation].location
  if (knownStep(operation) && TRACE_STEPS[operation].location)
    return `${TRACE_STEPS[operation].location}.${operation.split(".")[1]}`
  if (channel === "runtime")
    return "background/diagnostics.ts · ActivityMonitor.record"
  if (operation === "fill" && result?.fillOutcome)
    return result.fillOutcome === "inactive" ||
      result.fillOutcome === "originChanged"
      ? "entrypoints/content.ts · fill"
      : "content/fill-handlers.ts · FillHandlers.fill"
  if (channel === "page") return "background/page.ts · sendToPage"
  if (channel === "clipboard") return "background/clipboard.ts · write"
  if (channel === "apple") return "lib/providers/apple/helper-port.ts"
  if (channel === "http") {
    if (source === "bitwarden")
      return "lib/providers/bitwarden/transport.ts · BitwardenTransport.send"
    if (source === "aliases") return "lib/email-forwarding-api.ts · requestJson"
    if (source === "breach")
      return "lib/security-check.ts · checkPasswordBreach"
  }
  if (operation === "vault.lookup")
    return "background/match-trace.ts · VaultQueries.lookup"
  if (operation === "vault.search")
    return "background/match-trace.ts · VaultQueries.search"
  if (operation === "vault.match")
    return "background/providers.ts · Providers.loginsForPage"
  if (operation === "shortcut.fill")
    return "background/fill-shortcut.ts · fillFirst"
  if (operation.startsWith("vault."))
    return `background/vault-step.ts · VaultSteps.${operation.slice(6)}`
  return undefined
}
