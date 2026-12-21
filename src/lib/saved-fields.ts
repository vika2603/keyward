import { storage } from "wxt/utils/storage"
import type { FieldChoice, FieldRule } from "./field-roles"
import { serialQueue } from "./serial-queue"

export type SavedField = FieldRule & { origin: string }
export const fieldRules = storage.defineItem<SavedField[]>("local:fieldRoles", {
  fallback: [],
})

const queue = serialQueue()
function write(task: () => Promise<void>) {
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
  return write(async () => {
    const rules = (await fieldRules.getValue()).filter(
      (item) => item.origin !== origin || item.key !== key,
    )
    if (role !== "auto") rules.push({ origin, key, role })
    await fieldRules.setValue(rules)
  })
}

// Only exact hosts are stored. A field correction stays available with built-ins off.
export const disabledFieldFixes = storage.defineItem<string[]>(
  "local:disabledFieldFixes",
  { fallback: [] },
)

export function setFieldFixes(host: string, enabled: boolean) {
  return write(async () => {
    const disabled = new Set(await disabledFieldFixes.getValue())
    if (enabled) disabled.delete(host)
    else disabled.add(host)
    await disabledFieldFixes.setValue([...disabled])
  })
}
