import { isRecord, recordAt } from "./guards"
import { VaultError } from "./providers/types"
import { isLoopbackHost } from "./site"

export const FORWARDING_SERVICES = [
  "simplelogin",
  "addyio",
  "fastmail",
  "firefoxRelay",
  "duckduckgo",
  "forwardEmail",
] as const

export type ForwardingService = (typeof FORWARDING_SERVICES)[number]

export type AliasMethod = ForwardingService | "plusEmail" | "catchAll"

export function isForwardingService(
  value: unknown,
): value is ForwardingService {
  return FORWARDING_SERVICES.some((service) => service === value)
}

/** What the user entered for one service; each service keeps its own, so a key goes only to its service. */
export interface ForwardingSettings {
  apiKey: string
  /** Required by Addy.io and ForwardEmail. */
  domain: string
  /** A self-hosted SimpleLogin or Addy.io server; empty for the service's own. */
  baseUrl: string
  /** Only send the current hostname when explicitly enabled for this service. */
  includeWebsite?: boolean
}

export function needsForwardingDomain(service: ForwardingService) {
  return service === "addyio" || service === "forwardEmail"
}

export const emptyForwardingSettings: ForwardingSettings = {
  apiKey: "",
  domain: "",
  baseUrl: "",
}

export interface ForwardingConfig {
  service: ForwardingService
  apiKey: string
  /** Required for Addy.io and ForwardEmail; optional/unused for others. */
  domain?: string
  /** Optional custom self-hosted base URL for SimpleLogin or Addy.io. */
  baseUrl?: string
  /** Optional active site hostname for alias note/description context. */
  website?: string
}

/** The servers of the services that can also be self-hosted. */
export const DEFAULT_BASE_URLS: Partial<Record<ForwardingService, string>> = {
  simplelogin: "https://app.simplelogin.io",
  addyio: "https://app.addy.io",
}

function normalizedBaseUrl(service: ForwardingService, raw?: string): string {
  const candidate = (raw?.trim() || DEFAULT_BASE_URLS[service] || "").replace(
    /\/+$/,
    "",
  )
  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    throw new VaultError("Invalid forwarding service URL", "invalidSite")
  }
  // The API key travels in a header, so plain HTTP is only for a server on this computer.
  const secure =
    parsed.protocol === "https:" ||
    (parsed.protocol === "http:" && isLoopbackHost(parsed.hostname))
  if (
    !secure ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  )
    throw new VaultError("Invalid forwarding service URL", "invalidSite")
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "")
}

export function isAliasDomain(domain: string): boolean {
  return (
    domain.includes(".") &&
    domain.length <= 253 &&
    domain
      .split(".")
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  )
}

export function isAliasAddress(address: string): boolean {
  const [local, domain, ...extra] = address.split("@")
  return (
    !!local &&
    !!domain &&
    extra.length === 0 &&
    address.length <= 254 &&
    local.length <= 64 &&
    !/[\s<>,;:"]/.test(local) &&
    !local.startsWith(".") &&
    !local.endsWith(".") &&
    !local.includes("..") &&
    isAliasDomain(domain)
  )
}

export function validForwardingUrl(service: ForwardingService, url: string) {
  try {
    normalizedBaseUrl(service, url)
    return true
  } catch {
    return false
  }
}

function aliasNote(website?: string): string {
  return website ? `Generated for ${website}` : ""
}

function requireDomain(config: ForwardingConfig, provider: string): string {
  const domain = config.domain?.trim()
  if (!domain || !isAliasDomain(domain))
    throw new VaultError(`${provider} requires a domain`, "invalidInput")
  return domain
}

function requireAlias(value: unknown, provider: string): string {
  if (typeof value !== "string" || !value)
    throw new VaultError(`${provider} returned no alias`, "alias.response")
  return value
}

function randomAliasLocalPart(length = 10): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("")
}

async function requestJson(
  url: string,
  init: RequestInit,
): Promise<Record<string, unknown>> {
  // A timed-out creation may already have succeeded. Never retry automatically.
  const signal = AbortSignal.timeout(15000)
  let response: Response
  let text: string
  try {
    response = await fetch(url, {
      ...init,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal,
    })
    text = await response.text()
  } catch (error) {
    throw new VaultError(
      "Alias request failed",
      signal.aborted ? "alias.timeout" : "network",
      { cause: error },
    )
  }
  if (response.status === 401 || response.status === 403)
    throw new VaultError("Alias credentials rejected", "alias.auth")
  if (response.status === 429)
    throw new VaultError("Alias request rate limited", "alias.rate")
  if (!response.ok)
    throw new VaultError("Alias request rejected", "alias.response")
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new VaultError("Malformed alias response", "alias.response")
  }
  if (!isRecord(parsed))
    throw new VaultError("Invalid alias response", "alias.response")
  return parsed
}

function postJson(
  url: string,
  headers: Record<string, string>,
  payload?: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  return requestJson(url, {
    method: "POST",
    headers: payload
      ? { "Content-Type": "application/json", ...headers }
      : headers,
    ...(payload ? { body: JSON.stringify(payload) } : {}),
  })
}

async function createSimpleLogin(config: ForwardingConfig): Promise<string> {
  const base = normalizedBaseUrl("simplelogin", config.baseUrl)
  const query = config.website
    ? `?hostname=${encodeURIComponent(config.website)}`
    : ""
  const body = await postJson(
    `${base}/api/alias/random/new${query}`,
    { Authentication: config.apiKey },
    { note: aliasNote(config.website) },
  )
  return requireAlias(body.email, "SimpleLogin")
}

async function createAddyIo(config: ForwardingConfig): Promise<string> {
  const base = normalizedBaseUrl("addyio", config.baseUrl)
  const domain = requireDomain(config, "Addy.io")
  const body = await postJson(
    `${base}/api/v1/aliases`,
    {
      Authorization: `Bearer ${config.apiKey}`,
      "X-Requested-With": "XMLHttpRequest",
    },
    { domain, description: aliasNote(config.website) },
  )
  return requireAlias(recordAt(body, "data")?.email, "Addy.io")
}

async function createFastmail(config: ForwardingConfig): Promise<string> {
  const capability = "https://www.fastmail.com/dev/maskedemail"
  const headers = {
    Authorization: `Bearer ${config.apiKey}`,
    "Content-Type": "application/json",
  }
  const session = await requestJson("https://api.fastmail.com/jmap/session", {
    method: "GET",
    headers,
  })
  const apiUrl = session.apiUrl
  const accountId = recordAt(session, "primaryAccounts")?.[capability]
  if (
    typeof apiUrl !== "string" ||
    !apiUrl.startsWith("https://") ||
    typeof accountId !== "string"
  ) {
    throw new VaultError(
      "Fastmail session lacked Masked Email access",
      "alias.auth",
    )
  }
  const jmap = await postJson(
    apiUrl,
    { Authorization: headers.Authorization },
    {
      using: ["urn:ietf:params:jmap:core", capability],
      methodCalls: [
        [
          "MaskedEmail/set",
          {
            accountId,
            create: {
              "keyward-alias": {
                state: "enabled",
                forDomain: config.website || "",
                description: aliasNote(config.website),
              },
            },
          },
          "0",
        ],
      ],
    },
  )
  const responses = jmap.methodResponses
  const first: unknown = Array.isArray(responses) ? responses[0] : null
  const result: unknown = Array.isArray(first) ? first[1] : null
  const created = recordAt(recordAt(result, "created"), "keyward-alias")
  return requireAlias(created?.email, "Fastmail")
}

async function createFirefoxRelay(config: ForwardingConfig): Promise<string> {
  const body = await postJson(
    "https://relay.firefox.com/api/v1/relayaddresses/",
    { Authorization: `Token ${config.apiKey}` },
    {
      enabled: true,
      generated_for: config.website || "",
      description: config.website || "",
    },
  )
  return requireAlias(body.full_address, "Firefox Relay")
}

async function createDuckDuckGo(config: ForwardingConfig): Promise<string> {
  const body = await postJson(
    "https://quack.duckduckgo.com/api/email/addresses",
    { Authorization: `Bearer ${config.apiKey}` },
  )
  const address = requireAlias(body.address, "DuckDuckGo")
  return address.includes("@") ? address : `${address}@duck.com`
}

async function createForwardEmail(config: ForwardingConfig): Promise<string> {
  const domain = requireDomain(config, "ForwardEmail")
  const localPart = randomAliasLocalPart(10)
  const body = await postJson(
    `https://api.forwardemail.net/v1/domains/${encodeURIComponent(domain)}/aliases`,
    { Authorization: `Basic ${btoa(`${config.apiKey}:`)}` },
    { name: localPart, description: aliasNote(config.website) },
  )
  const name = requireAlias(body.name, "ForwardEmail")
  return name.includes("@") ? name : `${name}@${domain}`
}

const FORWARDING_HANDLERS: Record<
  ForwardingService,
  (config: ForwardingConfig) => Promise<string>
> = {
  simplelogin: createSimpleLogin,
  addyio: createAddyIo,
  fastmail: createFastmail,
  firefoxRelay: createFirefoxRelay,
  duckduckgo: createDuckDuckGo,
  forwardEmail: createForwardEmail,
}

/** Creates one forwarded email alias via the user's configured provider API. */
export async function createForwardedAlias(
  config: ForwardingConfig,
): Promise<string> {
  const apiKey = config.apiKey.trim()
  if (!apiKey) throw new VaultError("An API key is required", "invalidInput")
  const alias = (
    await FORWARDING_HANDLERS[config.service]({ ...config, apiKey })
  ).trim()
  if (!isAliasAddress(alias))
    throw new VaultError("Invalid forwarded address", "alias.response")
  return alias
}

export const SERVICE_NAMES: [ForwardingService, string][] = [
  ["simplelogin", "SimpleLogin"],
  ["addyio", "Addy.io"],
  ["fastmail", "Fastmail Masked Email"],
  ["firefoxRelay", "Firefox Relay"],
  ["duckduckgo", "DuckDuckGo Email Protection"],
  ["forwardEmail", "ForwardEmail"],
]
