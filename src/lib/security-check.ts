import { traceHttp } from "./http-trace"
import { VaultError } from "./providers/types"
import { fetchService } from "./service-http"
import { isLoopbackHost, siteDomainOf } from "./site"
import changeUrls from "./site-data/apple-change-password-urls.json"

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
export async function checkPasswordBreach(
  password: string,
  parentId?: number,
): Promise<number> {
  if (!password) return 0
  const hash = await sha1HexUpper(password)
  const prefix = hash.slice(0, 5)
  const suffix = hash.slice(5)
  const span = traceHttp(parentId, () => ({
    source: "breach",
    operation: "password.range",
    method: "GET",
  }))
  let body: string
  let response: Response | undefined
  try {
    response = await fetchService(
      `https://api.pwnedpasswords.com/range/${prefix}`,
      {
        method: "GET",
        headers: { "Add-Padding": "true" },
      },
    )
    span?.headers(response.status)
    if (!response.ok)
      throw new VaultError(
        `Breach check responded with status ${response.status}`,
        "network",
      )
    body = await response.text()
    span?.finish()
  } catch (error) {
    const failure =
      error instanceof Error && error.name === "TimeoutError"
        ? "timeout"
        : "network"
    span?.finish(response && !response.ok ? "http" : failure)
    if (error instanceof VaultError) throw error
    throw new VaultError(
      "Could not reach the breach check service",
      "network",
      {
        cause: error,
      },
    )
  }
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

/** Only follow a packaged HTTPS destination within the same site. Keep custom ports local. */
const changePages = new Map(Object.entries(changeUrls))
export function changePasswordUrlFor(host: string | undefined): string | null {
  const trimmed = host?.trim()
  if (!trimmed) return null
  try {
    const url = new URL(`https://${trimmed}/.well-known/change-password`)
    if (
      url.username ||
      url.password ||
      url.pathname !== "/.well-known/change-password" ||
      url.search ||
      url.hash
    )
      return null
    if (url.port) return url.href
    const site = siteDomainOf(url.hostname)
    const target = changePages.get(url.hostname) ?? changePages.get(site)
    if (target) {
      const page = new URL(target)
      if (
        page.protocol === "https:" &&
        !page.username &&
        !page.password &&
        !page.port &&
        siteDomainOf(page.hostname) === site
      )
        return page.href
    }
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
