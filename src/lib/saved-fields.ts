import { storage } from "wxt/utils/storage"
import {
  FIELD_ROLES,
  type FieldChoice,
  type FieldRule,
  typeAcceptsRole,
} from "./field-roles"
import { isRecord, isStringArray } from "./guards"
import { serialQueue } from "./serial-queue"
import { parseUrl } from "./site"

export type SavedField = FieldRule & { origin: string }
export const fieldRules = storage.defineItem<SavedField[]>("local:fieldRoles", {
  fallback: [],
})

const queue = serialQueue()
export function withFieldWrite<T>(task: () => Promise<T>) {
  return globalThis.navigator?.locks
    ? navigator.locks.request("keyward.fieldRoles", task)
    : queue(task)
}

export async function rolesFor(origin: string) {
  const rules = (await fieldRules.getValue()).filter(
    (rule) => rule.origin === origin,
  )
  return rules.map(({ key, role }) => ({ key, role }))
}

export function setFieldRole(origin: string, key: string, role: FieldChoice) {
  return withFieldWrite(async () => {
    const rules = await fieldRules.getValue()
    const index = rules.findIndex(
      (item) => item.origin === origin && item.key === key,
    )
    if (role === "auto") {
      if (index < 0) return
      rules.splice(index, 1)
    } else rules[index < 0 ? rules.length : index] = { origin, key, role }
    await fieldRules.setValue(rules)
  })
}

// Only exact hosts are stored. A field correction stays available with built-ins off.
export const disabledFieldFixes = storage.defineItem<string[]>(
  "local:disabledFieldFixes",
  { fallback: [] },
)

export function setFieldFixes(host: string, enabled: boolean) {
  return withFieldWrite(async () => {
    const disabled = new Set(await disabledFieldFixes.getValue())
    if (enabled) disabled.delete(host)
    else disabled.add(host)
    await disabledFieldFixes.setValue([...disabled])
  })
}

/** Decode just the stable identity written by chooseRole. Never import a value or selector. */
export function fieldIdentity(key: string) {
  if (key.length > 4096) return null
  try {
    const parts: unknown = JSON.parse(key)
    if (
      !isStringArray(parts) ||
      (parts.length !== 5 && parts.length !== 6) ||
      parts.some((part) => part.length > 128) ||
      JSON.stringify(parts) !== key
    )
      return null
    const [type, id, name, formId, formName] = parts
    if (!type) return null
    if (parts.length === 6) {
      const fingerprint = parts[5] ?? ""
      if (id || name || !/^[a-f0-9]{16}$/.test(fingerprint)) return null
      return {
        type,
        name: `${type} #${fingerprint.slice(0, 6)}`,
        form: formId || formName,
      }
    }
    if (!(id || name)) return null
    return { type, name: id || name, form: formId || formName }
  } catch {
    return null
  }
}

export function isSavedFields(data: unknown): data is SavedField[] {
  if (!Array.isArray(data)) return false
  const seen = new Set<string>()
  return data.every((field: unknown) => {
    if (!isRecord(field) || Object.keys(field).length !== 3) return false
    const { origin, key, role } = field
    if (typeof origin !== "string" || typeof key !== "string") return false
    const choice = FIELD_ROLES.find((value) => value === role)
    const identity = fieldIdentity(key)
    if (
      !choice ||
      choice === "auto" ||
      !identity ||
      !typeAcceptsRole(identity.type, choice)
    )
      return false
    const url = parseUrl(origin)
    if (
      !url ||
      !["https:", "http:"].includes(url.protocol) ||
      url.origin !== origin
    )
      return false
    const id = JSON.stringify([origin, key])
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}
