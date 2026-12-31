import { PlusIcon, XIcon } from "lucide-react"
import { SecretInput } from "@/components/keyward/secret-input"
import { InlineButton, ToolButton } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { SelectList } from "@/components/ui/select"
import { type MessageKey, t } from "@/lib/i18n"
import type { CustomField } from "@/lib/providers/types"

type CustomFieldKind = CustomField["kind"]
type LinkTarget = Extract<CustomField, { kind: "linked" }>["linkedTo"]

const KIND_LABELS: Record<CustomFieldKind, MessageKey> = {
  text: "popup.edit.fieldKind.text",
  hidden: "popup.edit.fieldKind.hidden",
  checkbox: "popup.edit.fieldKind.checkbox",
  linked: "popup.edit.fieldKind.linked",
}
const KINDS = Object.keys(KIND_LABELS) as CustomFieldKind[]

const LINK_LABELS: Record<LinkTarget, MessageKey> = {
  username: "popup.detail.username",
  password: "popup.detail.password",
}
const LINK_TARGETS = Object.keys(LINK_LABELS) as LinkTarget[]

/** The field turned into another kind; a value carries over between text and hidden fields. */
function withKind(field: CustomField, kind: CustomFieldKind): CustomField {
  const value =
    field.kind === "text" || field.kind === "hidden" ? field.value : ""
  switch (kind) {
    case "text":
    case "hidden":
      return { kind, name: field.name, value }
    case "checkbox":
      return { kind, name: field.name, checked: false }
    case "linked":
      return { kind, name: field.name, linkedTo: "username" }
  }
}

/** A login's custom fields as a list of small forms, each with a name, a type and a value. */
export function CustomFieldsEditor(props: {
  fields: CustomField[]
  onChange: (fields: CustomField[]) => void
}) {
  const replace = (index: number, next: CustomField) =>
    props.onChange(
      props.fields.map((field, position) =>
        position === index ? next : field,
      ),
    )
  const remove = (index: number) =>
    props.onChange(props.fields.filter((_, position) => position !== index))
  const add = () =>
    props.onChange([...props.fields, { kind: "text", name: "", value: "" }])

  return (
    <div className="flex flex-col gap-1.5">
      {props.fields.map((field, index) => (
        <CustomFieldEditor
          // biome-ignore lint/suspicious/noArrayIndexKey: field names may repeat while typed; their position is their identity.
          key={index}
          field={field}
          onChange={(next) => replace(index, next)}
          onRemove={() => remove(index)}
        />
      ))}
      <InlineButton className="self-start" onClick={add}>
        <PlusIcon />
        {t("popup.edit.addField")}
      </InlineButton>
    </div>
  )
}

function CustomFieldEditor(props: {
  field: CustomField
  onChange: (field: CustomField) => void
  onRemove: () => void
}) {
  const { field } = props
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-border/80 bg-muted/25 p-2">
      <div className="flex items-center gap-1">
        <Input
          value={field.name}
          placeholder={t("popup.edit.fieldName")}
          aria-label={t("popup.edit.fieldName")}
          onChange={(event) =>
            props.onChange({ ...field, name: event.target.value })
          }
          autoComplete="off"
          spellCheck={false}
          required
        />
        <SelectList
          value={field.kind}
          onValueChange={(kind) => {
            if (kind) props.onChange(withKind(field, kind))
          }}
          items={KINDS.map((kind) => ({
            value: kind,
            label: t(KIND_LABELS[kind]),
          }))}
          className="w-28 shrink-0"
          label={t("popup.edit.fieldKind")}
          align="end"
        />
        <ToolButton
          actionLabel={t("popup.edit.removeField")}
          className="mr-0.5"
          onClick={props.onRemove}
        >
          <XIcon />
        </ToolButton>
      </div>
      <FieldValueEditor field={field} onChange={props.onChange} />
    </div>
  )
}

function FieldValueEditor({
  field,
  onChange,
}: {
  field: CustomField
  onChange: (field: CustomField) => void
}) {
  switch (field.kind) {
    case "text":
      return (
        <Input
          value={field.value}
          placeholder={t("popup.edit.fieldValue")}
          aria-label={t("popup.edit.fieldValue")}
          onChange={(event) =>
            onChange({ ...field, value: event.target.value })
          }
          autoComplete="off"
        />
      )
    case "hidden":
      return (
        <SecretInput
          showLabel={t("popup.detail.showField")}
          hideLabel={t("popup.detail.hideField")}
          value={field.value}
          placeholder={t("popup.edit.fieldValue")}
          aria-label={t("popup.edit.fieldValue")}
          onChange={(event) =>
            onChange({ ...field, value: event.target.value })
          }
        />
      )
    case "checkbox":
      return (
        <label className="flex items-center gap-2 py-1 text-sm">
          <Checkbox
            checked={field.checked}
            onCheckedChange={(checked) => onChange({ ...field, checked })}
          />
          {t("popup.edit.fieldChecked")}
        </label>
      )
    case "linked":
      return (
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">
            {t("popup.edit.linkedTo")}
          </span>
          <SelectList
            value={field.linkedTo}
            onValueChange={(linkedTo) => {
              if (linkedTo) onChange({ ...field, linkedTo })
            }}
            items={LINK_TARGETS.map((target) => ({
              value: target,
              label: t(LINK_LABELS[target]),
            }))}
            size="sm"
            className="w-28"
            label={t("popup.edit.linkedTo")}
          />
        </div>
      )
  }
}
