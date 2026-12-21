import type { FieldRole } from "./field-roles"
import data from "./site-data/site-fixes.json"

export type ForcedFormKind = "login" | "signup"
export interface SiteFixRule {
  domain: string
  pathPrefix?: string
  fields?: Partial<Record<FieldRole, string[]>>
  formTypeSettings?: Record<string, ForcedFormKind>
  formBoundarySelector?: string
  failsafeSettings?: { maxInputsPerPage?: number; maxInputsPerForm?: number }
}

export const SITE_FIXES: readonly SiteFixRule[] = data

/** Most specific first. A bare host lookup lists all paths covered on this host. */
export function matchingFixes(
  hostname: string,
  pathname?: string,
  rules = SITE_FIXES,
) {
  const host = hostname.toLowerCase().replace(/\.$/, "")
  return rules
    .filter(
      ({ domain, pathPrefix }) =>
        (host === domain || host.endsWith(`.${domain}`)) &&
        (!pathname ||
          !pathPrefix ||
          pathname === pathPrefix ||
          pathname.startsWith(`${pathPrefix}/`)),
    )
    .sort(
      (a, b) =>
        b.domain.length - a.domain.length ||
        (b.pathPrefix?.length ?? 0) - (a.pathPrefix?.length ?? 0),
    )
}

export function hasFieldFix(rule: SiteFixRule) {
  return !!(rule.fields || rule.formTypeSettings || rule.formBoundarySelector)
}
