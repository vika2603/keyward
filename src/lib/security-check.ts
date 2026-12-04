import { VaultError } from "./providers/types"
import { isLoopbackHost } from "./site"

async function sha1HexUpper(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  const digest = await crypto.subtle.digest("SHA-1", bytes)
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  )
    .join("")
    .toUpperCase()
}

/**
 * Checks whether `password` appears in Have I Been Pwned using k-anonymity: sends only the first
 * 5 uppercase SHA-1 hex characters with `Add-Padding: true` and matches the remaining 35 locally.
 * Returns the breach occurrence count (0 when not found).
 */
export async function checkPasswordBreach(password: string): Promise<number> {
  if (!password) return 0
  const hash = await sha1HexUpper(password)
  const prefix = hash.slice(0, 5)
  const suffix = hash.slice(5)
  let response: Response
  try {
    response = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      method: "GET",
      headers: { "Add-Padding": "true" },
      cache: "no-store",
      credentials: "omit",
    })
  } catch (error) {
    throw new VaultError(
      "Could not reach the breach check service",
      "network",
      {
        cause: error,
      },
    )
  }
  if (!response.ok)
    throw new VaultError(
      `Breach check responded with status ${response.status}`,
      "network",
    )
  const body = await response.text()
  for (const line of body.split(/\r?\n/)) {
    const [candidate, countText] = line.trim().split(":")
    if (!candidate || !countText) continue
    if (candidate.toUpperCase() === suffix) {
      const count = Number.parseInt(countText, 10)
      return Number.isFinite(count) && count > 0 ? count : 0
    }
  }
  return 0
}

/** Standard /.well-known/change-password URL for a site host, or null for non-web hosts. */
export function changePasswordUrlFor(host: string | undefined): string | null {
  const trimmed = host?.trim()
  if (!trimmed) return null
  try {
    const url = new URL(`https://${trimmed}/.well-known/change-password`)
    return url.href
  } catch {
    return null
  }
}

/** Whether a saved URI uses unencrypted HTTP on a non-local host. */
export function isInsecureHttpUri(uri: string): boolean {
  const trimmed = uri.trim()
  if (!/^http:\/\//i.test(trimmed)) return false
  try {
    const { hostname } = new URL(trimmed)
    return !isLoopbackHost(hostname)
  } catch {
    return false
  }
}
