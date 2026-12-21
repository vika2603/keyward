import { isPartOfSite } from "./site"
import hosts from "./site-data/apple-2fa.json"

export function appendsCode(host: string): boolean {
  return hosts.some((domain) => isPartOfSite(host, domain))
}

/** For comparison only. A numeric suffix alone is never a reason to change a password. */
export function possibleCodePrefixes(
  host: string,
  submitted: string,
): string[] {
  if (!appendsCode(host)) return []
  const prefixes: string[] = []
  for (const size of [6, 7, 8]) {
    if (submitted.length <= size || !/^\d+$/.test(submitted.slice(-size))) break
    prefixes.push(submitted.slice(0, -size))
  }
  return prefixes
}

export function hasAppendedCode(
  host: string,
  submitted: string,
  saved: string,
) {
  return possibleCodePrefixes(host, submitted).includes(saved)
}
