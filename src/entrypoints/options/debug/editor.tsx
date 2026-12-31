import * as Icons from "lucide-react"
import { useId, useLayoutEffect, useMemo, useRef } from "react"
import { FormError } from "@/components/keyward/form-field"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/field"
import { Textarea } from "@/components/ui/input"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { cn } from "@/lib/utils"
import { FieldHelp } from "../field-help"
import { Segmented } from "../parts"
import { MessageFieldsEditor } from "./message-fields"
import { labels } from "./messages"
import { RequestParameters } from "./parameters"
import { formFieldsOf } from "./request"
import type { DraftEditor } from "./use-draft"
import { canCancel, type Protocol } from "./use-protocol"

function ActionHint(props: {
  ready: boolean
  needsPairing: boolean
  pending: Protocol["pending"]
  post: boolean
}) {
  const text = labels()
  if (canCancel(props.pending)) return text.runningHint
  if (props.needsPairing) return text.pairFirst
  if (!props.ready) return text.notReady
  if (props.post) return text.postHint
  return (
    <KbdGroup>
      <Kbd>{navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl"}</Kbd>
      <Kbd>Enter</Kbd>
    </KbdGroup>
  )
}

export function Editor(
  props: Protocol & { onShowLog: () => void; editor: DraftEditor },
) {
  const { pending, run, cancel, editor } = props
  const text = labels()
  const hasResult =
    !pending && props.entries[0] && "cmd" in props.entries[0].request
  const { kind, draft, mode, update, issue } = editor
  const bodyId = useId()
  const errorId = useId()
  const jsonInput = useRef<HTMLTextAreaElement>(null)
  const bodyError = editor.error?.input === "body" ? editor.error.message : null
  useLayoutEffect(() => {
    if (bodyError) jsonInput.current?.focus()
  }, [bodyError])
  const { selected } = editor
  const optional = selected?.optionalField
  const defaults = useMemo(
    () => (selected ? formFieldsOf(selected.body, selected.optionalField) : []),
    [selected],
  )
  const paired = props.state?.phase === "paired"
  const available =
    paired ||
    props.state?.phase === "unpaired" ||
    props.state?.phase === "awaitingCode"
  const ready = kind === "rawQuery" ? paired : available
  function send() {
    if (!ready || pending) return
    const request = editor.request()
    if (request) void run(request)
  }

  return (
    <form
      className="@container flex min-h-0 min-w-0 flex-col self-start @min-[54rem]/page:max-h-full [&_:is(input,textarea,button)]:scroll-mb-20"
      aria-label={text.request}
      onSubmit={(event) => event.preventDefault()}
      onFocus={(event) => {
        // Apply the scroll margin even when the sticky send bar covers an in-view input.
        const field = event.target
        if (
          field instanceof HTMLInputElement ||
          field instanceof HTMLTextAreaElement
        )
          field.scrollIntoView({ block: "nearest" })
      }}
      onKeyDown={(event) => {
        if (
          event.key === "Enter" &&
          (event.metaKey || event.ctrlKey) &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault()
          if (!event.repeat) send()
        }
      }}
    >
      <div className="relative min-h-0 @min-[54rem]/page:overflow-y-auto">
        <RequestParameters editor={editor} />
        <div className="flex min-w-0 flex-col gap-2 border-t px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <Label htmlFor={mode === "json" ? bodyId : undefined}>
                {kind === "rawQuery" ? text.body : text.message}
              </Label>
              {kind === "rawQuery" && (
                <>
                  <span className="inline-flex items-center gap-1 rounded bg-sky-500/10 px-1.5 text-xs leading-5 text-sky-800 dark:text-sky-300">
                    <Icons.LockKeyhole className="size-3" />
                    {text.encrypted}
                  </span>
                  <FieldHelp name={text.body} hint={text.bodyHelp} />
                </>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {mode === "json" && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={editor.format}
                >
                  {text.format}
                </Button>
              )}
              <Segmented
                label={text.bodyMode}
                value={mode}
                options={
                  [
                    ["form", text.form],
                    ["json", text.json],
                  ] as const
                }
                onChange={editor.switchMode}
              />
            </div>
          </div>
          {optional &&
            mode === "json" &&
            (!editor.body || !Object.hasOwn(editor.body, optional.key)) && (
              <Button
                size="xs"
                variant="outline"
                className="self-start font-mono"
                onClick={() => editor.addOptional(optional)}
              >
                <Icons.Plus />
                {optional.key}
              </Button>
            )}
          {typeof draft.body === "string" ? (
            <Textarea
              ref={jsonInput}
              id={bodyId}
              spellCheck={false}
              autoComplete="off"
              value={draft.body}
              onChange={(event) => update({ body: event.target.value })}
              aria-invalid={!!bodyError || undefined}
              aria-describedby={bodyError ? errorId : undefined}
              className={cn(
                "field-sizing-content max-h-96 bg-canvas px-3 py-2.5 font-mono text-[13px] leading-5 dark:bg-canvas",
                editor.advanced
                  ? "min-h-[clamp(8rem,18vh,20rem)]"
                  : "min-h-[clamp(11rem,26vh,24rem)]",
              )}
            />
          ) : (
            <MessageFieldsEditor
              defaults={defaults}
              fields={draft.body}
              error={issue}
              onChange={(body) => update({ body })}
            />
          )}
          <FormError id={errorId}>{bodyError}</FormError>
        </div>
      </div>
      <div className="sticky bottom-0 z-10 flex shrink-0 items-center justify-between gap-3 border-t bg-background px-3 py-2 @min-[54rem]/page:static">
        {hasResult && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="@min-[54rem]/page:hidden"
            onClick={props.onShowLog}
          >
            <Icons.ArrowDown />
            {text.viewLog}
          </Button>
        )}
        <span
          className={cn(
            "min-w-0 text-xs text-muted-foreground",
            hasResult && "hidden @min-[54rem]/page:block",
          )}
        >
          <ActionHint
            ready={ready}
            needsPairing={kind === "rawQuery" && available && !paired}
            pending={pending}
            post={kind === "rawPost"}
          />
        </span>
        {canCancel(pending) ? (
          <Button
            type="button"
            variant="outline"
            disabled={props.cancelling}
            onClick={() => void cancel()}
          >
            <Icons.Square />
            {props.cancelling ? text.cancelling : text.cancel}
          </Button>
        ) : (
          <Button
            type="button"
            disabled={!!pending || !ready || !!issue}
            aria-keyshortcuts="Meta+Enter Control+Enter"
            className="min-w-24 enabled:bg-brand-ink enabled:text-background enabled:hover:opacity-90"
            onClick={send}
          >
            <Icons.Send />
            {pending === "rawPost" ? text.running : text.run}
          </Button>
        )}
      </div>
    </form>
  )
}
