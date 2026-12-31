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

export function isBoolean(value: unknown) {
  return typeof value === "boolean"
}

export function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
}

/** Whether a field that may be left out is either missing or a string. */
export function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string"
}

/** Use the same field definitions to type preferences and to filter stored or imported data. */
export function checkedFields<T extends object>(
  checks: {
    [K in keyof T]: (value: unknown) => value is T[K]
  },
) {
  const keys = Object.keys(checks) as (keyof T & string)[]
  function read(
    input: Record<string, unknown>,
    selected: readonly (keyof T & string)[] = keys,
  ) {
    const result: Partial<T> = {}
    function take<K extends keyof T & string>(key: K) {
      const value = input[key]
      if (checks[key](value)) result[key] = value
    }
    for (const key of selected) take(key)
    return result
  }
  return { keys, read }
}
