import { useState } from "react"
import { FormField } from "@/components/keyward/form-field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { t } from "@/lib/i18n"
import type { CustomField } from "@/lib/providers/types"
import {
  RECORD_FIELDS,
  type RecordField,
  type VaultRecord,
} from "@/lib/vault-record"
import { RevealButton } from "./detail/detail-parts"

const sensitive = new Set<RecordField>([
  "number",
  "code",
  "ssn",
  "passportNumber",
  "licenseNumber",
  "privateKey",
])
export function recordDetails(record: VaultRecord): CustomField[] {
  return RECORD_FIELDS[record.kind].flatMap<CustomField>((field) => {
    const value = record.values[field]
    return value
      ? [
          {
            name: t(`popup.record.${field}`),
            value,
            kind: sensitive.has(field) ? "hidden" : "text",
          },
        ]
      : []
  })
}

function RecordInput({
  field,
  value,
  onChange,
}: {
  field: RecordField
  value: string
  onChange: (value: string) => void
}) {
  const [shown, setShown] = useState(false)
  const secret = sensitive.has(field)
  const masked = secret && !shown
  const props = {
    id: `record-${field}`,
    value,
    autoComplete: "off",
    spellCheck: false,
    required: field === "privateKey",
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => onChange(event.target.value),
  }
  return (
    <FormField label={t(`popup.record.${field}`)} htmlFor={props.id}>
      <div className="relative">
        {field === "privateKey" || field === "publicKey" ? (
          <Textarea
            {...props}
            rows={4}
            className={
              masked
                ? "min-h-22 pr-9 font-mono [-webkit-text-security:disc]"
                : "min-h-22 pr-9 font-mono"
            }
          />
        ) : (
          <Input
            {...props}
            className={secret ? "pr-9" : undefined}
            type={masked ? "password" : "text"}
          />
        )}
        {secret && (
          <div className="absolute top-0 right-1 flex h-8 items-center">
            <RevealButton
              shown={shown}
              showLabel={t("popup.detail.showField")}
              hideLabel={t("popup.detail.hideField")}
              onClick={() => setShown(!shown)}
            />
          </div>
        )}
      </div>
    </FormField>
  )
}
export function RecordFields({
  record,
  onChange,
}: {
  record: VaultRecord
  onChange: (record: VaultRecord) => void
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      {RECORD_FIELDS[record.kind].map((field) => (
        <div
          key={field}
          className={
            [
              "expMonth",
              "expYear",
              "city",
              "state",
              "postalCode",
              "country",
            ].includes(field)
              ? "min-w-0"
              : "col-span-2 min-w-0"
          }
        >
          <RecordInput
            field={field}
            value={record.values[field] ?? ""}
            onChange={(value) =>
              onChange({
                ...record,
                values: { ...record.values, [field]: value },
              })
            }
          />
        </div>
      ))}
    </div>
  )
}
