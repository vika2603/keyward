/** Structured, non-login Bitwarden items. Only the kind belongs in a list row. */
export const RECORD_FIELDS = {
  card: ["cardholderName", "brand", "number", "expMonth", "expYear", "code"],
  identity: [
    "title",
    "firstName",
    "middleName",
    "lastName",
    "company",
    "username",
    "email",
    "phone",
    "address1",
    "address2",
    "address3",
    "city",
    "state",
    "postalCode",
    "country",
    "ssn",
    "passportNumber",
    "licenseNumber",
  ],
  sshKey: ["privateKey", "publicKey", "keyFingerprint"],
} as const
export type RecordKind = keyof typeof RECORD_FIELDS
export const RECORD_KINDS = Object.keys(RECORD_FIELDS) as RecordKind[]
export function isRecordKind(value: unknown): value is RecordKind {
  return typeof value === "string" && Object.hasOwn(RECORD_FIELDS, value)
}
export type RecordField = (typeof RECORD_FIELDS)[RecordKind][number]
export interface VaultRecord {
  kind: RecordKind
  values: Partial<Record<RecordField, string>>
}
export const RECORD_TYPES = { card: 3, identity: 4, sshKey: 5 } as const
export function recordKindOf(type: unknown): RecordKind | undefined {
  return RECORD_KINDS.find((kind) => RECORD_TYPES[kind] === type)
}
