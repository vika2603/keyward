import type { FieldChoice, FieldRole, FieldRule } from "@/lib/field-roles"
import { typeAcceptsRole } from "@/lib/field-roles"
import { deepInputs } from "./deep-dom"
import { hasAutocomplete } from "./field-hints"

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

// Framework-generated IDs can change on every visit. Do not use these as the only
// persistent identity, or weaken the exact fieldKey used for live fill targets.
const generatedId =
  /^(?::r[\da-z]+:|_r_[\da-z]+_|(?:el-id|radix-|headlessui-|input-|mui-).*\d.*|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i

/** A synchronous local fingerprint for unnamed fields. Never write the hint or path to storage. */
function hintFingerprint(input: HTMLInputElement) {
  const hint =
    input.getAttribute("data-testid")?.trim() ||
    input.getAttribute("aria-label")?.trim() ||
    input.placeholder.trim() ||
    [
      "username",
      "email",
      "current-password",
      "new-password",
      "one-time-code",
    ].find((token) => hasAutocomplete(input, token))
  if (!hint || hint.length > 256) return null
  const text = JSON.stringify([input.ownerDocument.location?.pathname, hint])
  let a = 2166136261
  let b = 5381
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    a = Math.imul(a ^ code, 16777619)
    b = Math.imul(b, 33) ^ code
  }
  return [a, b].map((n) => (n >>> 0).toString(16).padStart(8, "0")).join("")
}

function roleKeys(input: HTMLInputElement): string[] {
  const exact = fieldKey(input)
  const form = input.form
  const formId = form?.id ?? ""
  const formName = form?.name ?? ""
  const name = input.name
  const id = name || generatedId.test(input.id) ? "" : input.id
  const parts = [
    input.type,
    id,
    name,
    formName || generatedId.test(formId) ? "" : formId,
    formName,
  ]
  // A generated ID may be reassigned to another field on the next visit.
  // Never fall back to it when the stable key is missing or ambiguous.
  const keys = exact && !generatedId.test(input.id) ? [exact] : []
  if (parts.some((part) => part.length > 128)) return keys
  if (!id && !name) {
    const fingerprint = hintFingerprint(input)
    if (!fingerprint) return keys
    parts.push(fingerprint)
  }
  const stable = JSON.stringify(parts)
  if (stable !== exact) keys.push(stable)
  return keys
}

// Check all saved keys in one walk per scan. Never reuse the snapshot for a later fill.
const scans = new WeakMap<Document, Map<string, HTMLInputElement | null>>()
export function withRoleScan<T>(
  doc: Document,
  inputs: () => readonly HTMLInputElement[],
  run: () => T,
): T {
  const rules = saved.get(doc)
  if (!rules || scans.has(doc)) return run()
  const matches = new Map<string, HTMLInputElement | null>()
  for (const input of inputs()) {
    for (const key of roleKeys(input)) {
      if (rules.has(key)) matches.set(key, matches.has(key) ? null : input)
    }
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
    (field) => field !== input && roleKeys(field).includes(key),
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
  for (const key of roleKeys(input)) {
    const role = rules.get(key)
    if (role && unique(input, key)) return role
  }
  return null
}
export function acceptsRole(input: HTMLInputElement, choice: FieldChoice) {
  return typeAcceptsRole(input.type, choice)
}
export function chooseRole(input: HTMLInputElement, choice: FieldChoice) {
  if (!acceptsRole(input, choice)) return false
  const keys = roleKeys(input).filter((candidate) => unique(input, candidate))
  const rules = saved.get(input.ownerDocument)
  // Edit an existing correction in place. For new ones prefer the stable, unique key.
  const key = keys.find((candidate) => rules?.has(candidate)) ?? keys.at(-1)
  temporary.delete(input)
  if (!key) {
    if (choice !== "auto")
      temporary.set(input, { type: input.type, role: choice })
    return null
  }
  return key
}
