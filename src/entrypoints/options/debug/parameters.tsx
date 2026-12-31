import { RotateCcwIcon } from "lucide-react"
import { useId, useLayoutEffect, useRef } from "react"
import { ChoiceSelect } from "@/components/keyward/choice-select"
import { Details } from "@/components/keyward/details"
import { FormError } from "@/components/keyward/form-field"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { FieldHelp } from "../field-help"
import { labels } from "./messages"
import { MethodSelect } from "./method-select"
import { type Draft, outerUrl } from "./request"
import type { DraftEditor } from "./use-draft"

function Parameter(props: {
  label: string
  hint: string
  editor: DraftEditor
  name: "cmd" | "qid" | "replyCmd" | "timeoutMs"
  placeholder?: string
}) {
  const { editor, name } = props
  const id = useId()
  const error = editor.error?.input === name ? editor.error.message : null
  const input = useRef<HTMLInputElement>(null)
  // An advanced field may mount only after an attempted send opens the section.
  useLayoutEffect(() => {
    if (error) input.current?.focus()
  }, [error])
  return (
    <Field className="min-w-0 gap-1.5">
      <div className="flex items-center gap-1">
        <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
        <FieldHelp name={props.label} hint={props.hint} />
      </div>
      <Input
        ref={input}
        id={id}
        aria-invalid={!!error || undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        inputMode={name === "qid" ? "text" : "numeric"}
        autoComplete="off"
        spellCheck={false}
        className="font-mono text-[13px]"
        value={editor.draft[name]}
        onChange={(event) => editor.update({ [name]: event.target.value })}
        placeholder={props.placeholder}
      />
      <FormError id={`${id}-error`}>{error}</FormError>
    </Field>
  )
}

function UrlParameter({ editor }: { editor: DraftEditor }) {
  const text = labels()
  const { draft, body, update } = editor
  const id = useId()
  const following = draft.urlMode === "follow"
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center gap-1">
        <FieldLabel htmlFor={id}>{text.outerUrl}</FieldLabel>
        <span className="rounded bg-muted px-1.5 text-xs leading-5 text-muted-foreground">
          {text.plaintext}
        </span>
        <FieldHelp name={text.outerUrl} hint={text.urlHelp} />
      </div>
      <div className="flex min-w-0 flex-col gap-2 @sm:flex-row">
        <ChoiceSelect<Draft["urlMode"]>
          id={id}
          className="w-full @sm:w-44"
          label={text.urlMode}
          value={draft.urlMode}
          names={[
            ["follow", text.useBodyUrl],
            ["manual", text.manualUrl],
            ["omit", text.omitUrl],
          ]}
          onChange={(urlMode) => update({ urlMode })}
        />
        {draft.urlMode !== "omit" && (
          <Input
            aria-label={text.outerUrl}
            readOnly={following}
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 font-mono text-[13px] read-only:bg-muted/40 read-only:text-muted-foreground @sm:flex-1"
            value={outerUrl(draft, body)}
            placeholder={following ? text.noUrl : text.optional}
            onChange={(event) => update({ url: event.target.value })}
          />
        )}
      </div>
    </div>
  )
}

function AdvancedParameters({ editor }: { editor: DraftEditor }) {
  const text = labels()
  const { kind, selected } = editor
  const transportId = useId()
  return (
    <div className="flex flex-col gap-3 pt-3">
      <div className="grid min-w-0 grid-cols-[minmax(6rem,25%)_minmax(0,1fr)] gap-3">
        <Parameter
          label={text.command}
          hint={text.commandHelp}
          editor={editor}
          name="cmd"
        />
        {!selected && (
          <Field className="min-w-0 gap-1.5">
            <FieldLabel className="min-h-5" htmlFor={transportId}>
              {text.transport}
            </FieldLabel>
            <ChoiceSelect
              id={transportId}
              className="w-full"
              label={text.transport}
              value={kind}
              names={[
                ["rawQuery", text.rawQuery],
                ["rawPlain", text.rawPlain],
                ["rawPost", text.rawPost],
              ]}
              onChange={editor.changeTransport}
            />
          </Field>
        )}
        {kind === "rawQuery" && (
          <div
            className={cn(
              "col-span-full min-w-0",
              selected && "@sm:col-span-1",
            )}
          >
            <Parameter
              label="QID"
              hint={text.qidHelp}
              editor={editor}
              name="qid"
            />
          </div>
        )}
      </div>
      {kind === "rawQuery" && <UrlParameter editor={editor} />}
      {kind !== "rawPost" && (
        <div className="grid gap-3 @sm:grid-cols-2">
          <Parameter
            label={text.reply}
            hint={text.replyHelp}
            placeholder={editor.draft.cmd || text.optional}
            editor={editor}
            name="replyCmd"
          />
          <Parameter
            label={text.timeout}
            hint={text.timeoutHelp}
            editor={editor}
            name="timeoutMs"
          />
        </div>
      )}
    </div>
  )
}

export function RequestParameters({ editor }: { editor: DraftEditor }) {
  const { advanced, advancedChanged } = editor
  const text = labels()
  const methodId = useId()
  return (
    <div className="flex min-w-0 flex-col gap-2 px-3 py-2">
      <Field className="min-w-0 gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <FieldLabel htmlFor={methodId}>{text.method}</FieldLabel>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            onClick={editor.reset}
          >
            <RotateCcwIcon />
            {text.reset}
          </Button>
        </div>
        <MethodSelect
          id={methodId}
          selected={editor.selected}
          onSelect={editor.select}
        />
      </Field>
      <Details
        title={
          <span
            title={advancedChanged ? text.advancedChanged : undefined}
            className={cn(advancedChanged && !advanced && "text-brand-ink")}
          >
            {text.advanced}
          </span>
        }
        open={advanced}
        onOpenChange={editor.changeAdvanced}
      >
        <AdvancedParameters editor={editor} />
      </Details>
    </div>
  )
}
