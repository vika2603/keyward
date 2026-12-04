/** Checks for values read where the type system cannot vouch for them: storage, messages, JSON. */

/** A plain object, as storage and JSON give one; an array is not. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** The plain object under `key` of a plain object, as nested JSON gives one; null otherwise. */
export function recordAt(
  value: unknown,
  key: string,
): Record<string, unknown> | null {
  if (!isRecord(value)) return null
  const field = value[key]
  return isRecord(field) ? field : null
}

export function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
}

/** Whether a field that may be left out is either missing or a string. */
export function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string"
}
