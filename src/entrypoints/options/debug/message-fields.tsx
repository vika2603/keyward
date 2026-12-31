import { PlusIcon, Trash2Icon } from "lucide-react"
import { useId, useLayoutEffect, useRef } from "react"
import { ChoiceSelect } from "@/components/keyward/choice-select"
import { FormError, FormField } from "@/components/keyward/form-field"
import { Button, ToolButton } from "@/components/ui/button"
import { Input, Textarea } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { FieldHelp } from "../field-help"
import { fieldHint, labels } from "./messages"
import type {
  FieldRow,
  FormFieldError,
  FormField as MessageField,
} from "./request"

const columns =
  "@min-[22rem]:grid-cols-[minmax(min(var(--key-width),24cqw),1fr)_5.75rem_minmax(0,1.65fr)_1.75rem]"

function MessageRow(props: {
  field: FieldRow
  single: boolean
  error?: FormFieldError
  update: (change: Partial<MessageField>) => void
  remove: () => void
}) {
  const { field, single, error } = props
  const text = labels()
  const keyId = useId()
  const typeId = useId()
  const valueId = useId()
  const errorId = useId()
  const validation = (input: "key" | "value") =>
    error?.input === input
      ? ({ "aria-invalid": true, "aria-describedby": errorId } as const)
      : {}
  // Keep the same control when the user types or removes a line break.
  const optional =
    field.suggestion?.key === field.key && field.type === "string"
  const multiline = field.type === "json" || field.type === "string"
  const valueProps = {
    id: valueId,
    autoComplete: "off",
    spellCheck: false,
    value: field.value,
    ...validation("value"),
  }
  return (
    <div
      className={cn(
        "grid min-w-0 grid-cols-[minmax(0,1fr)_6.75rem_1.75rem] items-start gap-2 py-1.5",
        !single && columns,
        !single && "@min-[22rem]:[&_[data-slot=field-label]]:sr-only",
      )}
    >
      <FormField label={text.fieldName} htmlFor={keyId} size="sm">
        <div className="relative">
          <Input
            id={keyId}
            className={cn(
              "pr-8 font-mono text-[13px] font-medium",
              !single &&
                "border-transparent hover:border-input dark:bg-transparent",
            )}
            value={field.key}
            autoComplete="off"
            spellCheck={false}
            placeholder={text.fieldName}
            onChange={(event) => props.update({ key: event.target.value })}
            {...validation("key")}
          />
          <div className="absolute top-1.5 right-1.5">
            <FieldHelp
              name={field.key || text.fieldName}
              hint={fieldHint(field.key)}
            />
          </div>
        </div>
        {error?.input === "key" && (
          <FormError id={errorId}>{error.message}</FormError>
        )}
      </FormField>
      <FormField label={text.fieldType} htmlFor={typeId} size="sm">
        <ChoiceSelect
          id={typeId}
          names={
            [
              ["string", text.typeString],
              ["number", text.typeNumber],
              ["boolean", text.typeBoolean],
              ["null", text.typeNull],
              ["json", text.typeJson],
            ] as const
          }
          value={field.type}
          label={text.fieldType}
          className="w-full border-transparent bg-muted/60 text-[13px] text-muted-foreground hover:border-input"
          onChange={(type) => props.update({ type })}
        />
      </FormField>
      <div
        className={cn(
          "col-span-full min-w-0",
          !single && "@min-[22rem]:col-span-1",
        )}
      >
        <FormField label={text.fieldValue} htmlFor={valueId} size="sm">
          {multiline ? (
            <Textarea
              {...valueProps}
              onChange={(event) => props.update({ value: event.target.value })}
              rows={1}
              placeholder={
                optional ? field.suggestion?.value || text.optional : undefined
              }
              className={cn(
                "field-sizing-content max-h-48 min-h-8 font-mono text-[13px] leading-5",
                field.type === "json" || field.key === "payload"
                  ? "min-h-20"
                  : "resize-none py-[5px]",
              )}
            />
          ) : (
            <Input
              {...valueProps}
              value={field.type === "null" ? "null" : field.value}
              readOnly={field.type === "null"}
              placeholder={
                field.type === "boolean" ? "true / false" : undefined
              }
              onChange={(event) => props.update({ value: event.target.value })}
              className="font-mono text-[13px] read-only:bg-muted read-only:text-muted-foreground"
            />
          )}
          {error?.input === "value" && (
            <FormError id={errorId}>{error.message}</FormError>
          )}
        </FormField>
      </div>
      <ToolButton
        className={cn(
          "col-start-3 row-start-1 mt-5.5 text-muted-foreground hover:text-destructive",
          !single && "@min-[22rem]:col-start-4 @min-[22rem]:mt-0.5",
        )}
        actionLabel={text.removeField}
        onClick={props.remove}
      >
        <Trash2Icon />
      </ToolButton>
    </div>
  )
}

export function MessageFieldsEditor(props: {
  defaults: MessageField[]
  fields: FieldRow[]
  error: FormFieldError | null
  onChange: (fields: FieldRow[]) => void
}) {
  const { fields } = props
  const text = labels()
  const missing = props.defaults.filter(
    (item) => !fields.some((field) => field.key === item.key),
  )
  function append(field: MessageField) {
    focusIndex.current = fields.length
    props.onChange([...fields, { ...field, id: crypto.randomUUID() }])
  }
  const list = useRef<HTMLDivElement>(null)
  const add = useRef<HTMLButtonElement>(null)
  // Move focus as soon as the rows commit so a subsequent Tab is never undone.
  const focusIndex = useRef<number | null>(null)
  useLayoutEffect(() => {
    const index = focusIndex.current
    if (index === null) return
    focusIndex.current = null
    const target = fields[index]
      ? list.current?.children[index]?.querySelector("input")
      : add.current
    target?.focus()
  }, [fields])
  return (
    <div className="flex flex-col gap-1">
      <div
        className={cn(
          "divide-y",
          // Reserve room for the editable name, padding and its help button.
          fields.some((field) => field.key.length > 10)
            ? "[--key-width:9.75rem]"
            : "[--key-width:7.75rem]",
        )}
      >
        {fields.length === 0 && (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">
            {text.noFields}
          </p>
        )}
        {fields.length > 1 && (
          <div
            aria-hidden
            className={cn(
              columns,
              "hidden min-w-0 gap-2 pb-1.5 text-xs font-medium text-muted-foreground @min-[22rem]:grid",
            )}
          >
            <span>{text.fieldName}</span>
            <span>{text.fieldType}</span>
            <span>{text.fieldValue}</span>
          </div>
        )}
        <div className="divide-y" ref={list}>
          {fields.map((field, index) => (
            <MessageRow
              key={field.id}
              field={field}
              single={fields.length === 1}
              error={props.error?.index === index ? props.error : undefined}
              update={(change) =>
                props.onChange(fields.with(index, { ...field, ...change }))
              }
              remove={() => {
                focusIndex.current = Math.min(index, fields.length - 2)
                props.onChange(fields.filter((item) => item.id !== field.id))
              }}
            />
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Button
          ref={add}
          type="button"
          variant="ghost"
          size="sm"
          className="self-start text-brand-ink"
          onClick={() => append({ key: "", type: "string", value: "" })}
        >
          <PlusIcon />
          {text.addField}
        </Button>
        {missing.map((field) => (
          <Button
            key={field.key}
            variant="outline"
            size="xs"
            type="button"
            aria-label={`${text.restore} ${field.key}`}
            onClick={() => append(field)}
          >
            <PlusIcon />
            {field.key}
          </Button>
        ))}
      </div>
    </div>
  )
}
