import type { FieldChoice, FieldRole, FieldRule } from "@/lib/field-roles"
import { deepInputs } from "./deep-dom"

const saved = new WeakMap<Document, Map<string, FieldRole>>()
const temporary = new WeakMap<
  HTMLInputElement,
  { type: string; role: FieldRole }
>()

/** Never persist a field value, label, URL path or a selector supplied by the page. */
export function fieldKey(input: HTMLInputElement) {
  const parts = [
    input.type,
    input.id,
    input.name,
    input.form?.id ?? "",
    input.form?.name ?? "",
  ]
  if ((!input.id && !input.name) || parts.some((part) => part.length > 128))
    return null
  return JSON.stringify(parts)
}

// Check all saved keys in one walk per scan. Never reuse the snapshot for a later fill.
const scans = new WeakMap<Document, Map<string, HTMLInputElement | null>>()
export function withRoleScan<T>(doc: Document, run: () => T): T {
  const rules = saved.get(doc)
  if (!rules || scans.has(doc)) return run()
  const matches = new Map<string, HTMLInputElement | null>()
  for (const input of deepInputs(doc)) {
    const key = fieldKey(input)
    if (key && rules.has(key)) matches.set(key, matches.has(key) ? null : input)
  }
  scans.set(doc, matches)
  try {
    return run()
  } finally {
    scans.delete(doc)
  }
}

function unique(input: HTMLInputElement, key: string) {
  const scan = scans.get(input.ownerDocument)
  if (scan) return scan.get(key) === input
  return !deepInputs(input.ownerDocument).some(
    (field) => field !== input && fieldKey(field) === key,
  )
}

export function loadFieldRoles(doc: Document, rules: FieldRule[] = []) {
  if (!rules.length) saved.delete(doc)
  else saved.set(doc, new Map(rules.map(({ key, role }) => [key, role])))
}
export function userRole(input: HTMLInputElement): FieldRole | null {
  const local = temporary.get(input)
  if (local?.type === input.type) return local.role
  const rules = saved.get(input.ownerDocument)
  if (!rules) return null
  const key = fieldKey(input)
  if (!key) return null
  const role = rules.get(key)
  return role && unique(input, key) ? role : null
}
export function acceptsRole(input: HTMLInputElement, choice: FieldChoice) {
  const password = choice === "currentPassword" || choice === "newPassword"
  if (password && input.type !== "password") return false
  if (
    choice === "username" &&
    !["text", "email", "tel", "number", "search"].includes(input.type)
  )
    return false
  if (
    choice === "code" &&
    !["text", "tel", "number", "password"].includes(input.type)
  )
    return false
  return true
}
export function chooseRole(input: HTMLInputElement, choice: FieldChoice) {
  if (!acceptsRole(input, choice)) return false
  const key = fieldKey(input)
  temporary.delete(input)
  if (!key || !unique(input, key)) {
    if (choice !== "auto")
      temporary.set(input, { type: input.type, role: choice })
    return null
  }
  return key
}
