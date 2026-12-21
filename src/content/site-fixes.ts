/**
 * Declarative per-site overrides for pages whose markup misleads heuristics. Every selector is
 * checked against the live DOM; when a site changes its markup and a selector matches nothing,
 * detection falls back to heuristics.
 */

import type { FieldRole } from "@/lib/field-roles"
import {
  type ForcedFormKind,
  matchingFixes,
  type SiteFixRule,
} from "@/lib/site-fixes"
import { composedClosest } from "./deep-dom"
import { acceptsRole, userRole } from "./field-roles"

export interface ActiveSiteFixes {
  fields: NonNullable<SiteFixRule["fields"]>
  formTypeSettings: readonly (readonly [
    selector: string,
    kind: ForcedFormKind,
  ])[]
  formBoundarySelectors: readonly string[]
  maxInputsPerPage: number
  maxInputsPerForm: number
}

/**
 * Default upper bounds that keep giant data grids or spreadsheets from stalling page scans.
 * Sites with legitimate large pages can raise or disable scanning via `failsafeSettings`.
 */
export const DEFAULT_MAX_INPUTS_PER_PAGE = 500
export const DEFAULT_MAX_INPUTS_PER_FORM = 200

const disabled = new WeakSet<Document>()
export function setFieldFixesDisabled(doc: Document, off: boolean) {
  if (off) disabled.add(doc)
  else disabled.delete(doc)
}
export function documentFixes(doc: Document) {
  return siteFixesFor(doc.location, undefined, disabled.has(doc))
}

const EMPTY_FIXES: ActiveSiteFixes = {
  fields: {},
  formTypeSettings: [],
  formBoundarySelectors: [],
  maxInputsPerPage: DEFAULT_MAX_INPUTS_PER_PAGE,
  maxInputsPerForm: DEFAULT_MAX_INPUTS_PER_FORM,
}

export function siteFixesFor(
  location: Pick<Location, "hostname" | "pathname" | "search"> | null,
  rules?: readonly SiteFixRule[],
  disableFields = false,
): ActiveSiteFixes {
  if (!location?.hostname) return EMPTY_FIXES
  const matching = matchingFixes(location.hostname, location.pathname, rules)
  if (!matching.length) return EMPTY_FIXES
  const fields: ActiveSiteFixes["fields"] = {}
  const formTypeSettings: [string, ForcedFormKind][] = []
  const formBoundarySelectors: string[] = []
  let maxInputsPerPage = DEFAULT_MAX_INPUTS_PER_PAGE
  let maxInputsPerForm = DEFAULT_MAX_INPUTS_PER_FORM

  for (const rule of matching) {
    if (!disableFields) {
      for (const role of Object.keys(rule.fields ?? {}) as FieldRole[]) {
        fields[role] ??= rule.fields?.[role]
      }
      if (rule.formTypeSettings)
        formTypeSettings.push(...Object.entries(rule.formTypeSettings))
      if (rule.formBoundarySelector)
        formBoundarySelectors.push(rule.formBoundarySelector)
    }
    if (rule.failsafeSettings?.maxInputsPerPage !== undefined)
      maxInputsPerPage = rule.failsafeSettings.maxInputsPerPage
    if (rule.failsafeSettings?.maxInputsPerForm !== undefined)
      maxInputsPerForm = rule.failsafeSettings.maxInputsPerForm
  }

  return {
    fields,
    formTypeSettings,
    formBoundarySelectors,
    maxInputsPerPage,
    maxInputsPerForm,
  }
}

function safeMatches(element: Element, selector: string): boolean {
  try {
    return element.matches(selector)
  } catch {
    return false
  }
}

/** Ignored fields stay excluded even when they are hidden at submission. */
export function ignoredBySite(input: HTMLInputElement, fixes: ActiveSiteFixes) {
  return (
    fixes.fields.unknown?.some((selector) => safeMatches(input, selector)) ??
    false
  )
}

/** Resolve each role once per form. Never break a tie by DOM order. */
export function fieldOverrides(
  inputs: HTMLInputElement[],
  fixes: ActiveSiteFixes,
) {
  const roles = new Map<HTMLInputElement, FieldRole>()
  for (const kind of Object.keys(fixes.fields) as FieldRole[]) {
    if (kind === "unknown") continue
    for (const selector of fixes.fields[kind] ?? []) {
      const matches = inputs.filter(
        (input) =>
          safeMatches(input, selector) &&
          acceptsRole(input, kind) &&
          !userRole(input) &&
          !ignoredBySite(input, fixes),
      )
      if (matches.length !== 1 || !matches[0]) continue
      const field = matches[0]
      roles.set(field, roles.has(field) ? "unknown" : kind)
      break
    }
  }
  return roles
}

/** Forced form kind for `element`'s enclosing selector, or null to fall back to heuristics. */
export function forcedFormKind(
  element: Element,
  fixes: ActiveSiteFixes,
): ForcedFormKind | null {
  for (const [selector, kind] of fixes.formTypeSettings) {
    try {
      if (composedClosest(element, selector)) return kind
    } catch {
      // Ignore malformed selectors and keep falling back to heuristics.
    }
  }
  return null
}

/** Forced scope container matching `formBoundarySelectors`, or null to fall back to normal scope. */
export function forcedBoundaryOf(
  element: Element,
  fixes: ActiveSiteFixes,
): Element | null {
  for (const selector of fixes.formBoundarySelectors) {
    try {
      const boundary = composedClosest(element, selector)
      if (boundary) return boundary
    } catch {
      // Ignore malformed selectors and keep falling back to normal scope.
    }
  }
  return null
}
