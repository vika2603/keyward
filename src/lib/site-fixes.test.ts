import { expect, it } from "vitest"
import { FIELD_ROLES } from "./field-roles"
import { isHostName } from "./site"
import { matchingFixes, SITE_FIXES } from "./site-fixes"

// Keep the community format small. No script hooks, arbitrary URL regexes, CSS
// combinators, pseudo-classes, value selectors, or unbounded selectors per field.
it("bundles only declarative, bounded site fixes", () => {
  const seen = new Set<string>()
  for (const rule of SITE_FIXES) {
    const {
      domain,
      pathPrefix,
      fields,
      formBoundarySelector,
      formTypeSettings,
      failsafeSettings,
      ...extras
    } = rule
    expect(extras).toEqual({})
    expect(
      isHostName(domain) &&
        domain.includes(".") &&
        domain === domain.toLowerCase(),
    ).toBe(true)
    if (pathPrefix !== undefined)
      expect(pathPrefix).toMatch(/^\/[\w-]+(?:\/[\w-]+)*$/)
    const key = domain + (pathPrefix ?? "")
    expect(seen.has(key)).toBe(false)
    seen.add(key)
    for (const [kind, selectors] of Object.entries(fields ?? {})) {
      expect(FIELD_ROLES).toContain(kind)
      expect(kind).not.toBe("auto")
      expect(Array.isArray(selectors)).toBe(true)
      expect(selectors.length).toBeGreaterThan(0)
      expect(selectors.length).toBeLessThanOrEqual(5)
      for (const selector of selectors) {
        expect(selector).toMatch(
          /^input\[(?:id|name|autocomplete|placeholder|aria-label|can-field|data-[\w-]+)\*?="[^"\\\n]{1,96}"(?: i)?\]$/,
        )
      }
    }
    for (const [selector, kind] of Object.entries(formTypeSettings ?? {})) {
      expect(["login", "signup"]).toContain(kind)
      expect(selector).toMatch(/^[.#][a-zA-Z][\w-]{0,80}$/)
    }
    if (formBoundarySelector !== undefined)
      expect(formBoundarySelector).toMatch(/^[.#][a-zA-Z][\w-]{0,80}$/)
    for (const [name, limit] of Object.entries(failsafeSettings ?? {})) {
      expect(["maxInputsPerPage", "maxInputsPerForm"]).toContain(name)
      expect(Number.isInteger(limit) && limit >= 0 && limit <= 500).toBe(true)
    }
  }
})

it("requires a hostname and path boundary and orders more specific fixes first", () => {
  const rules = [
    { domain: "example.com" },
    { domain: "example.com", pathPrefix: "/login" },
    { domain: "id.example.com" },
  ]
  expect(matchingFixes("NOTexample.com", "/login", rules)).toEqual([])
  expect(matchingFixes("id.EXAMPLE.com", "/login/step", rules)).toEqual([
    rules[2],
    rules[1],
    rules[0],
  ])
  expect(matchingFixes("example.com", "/login-extra", rules)).toEqual([
    rules[0],
  ])
  expect(
    matchingFixes("accounts.google.com", "/v3/signin/identifier"),
  ).toHaveLength(1)
  expect(matchingFixes("accounts.google.com", "/other")).toHaveLength(0)
})
