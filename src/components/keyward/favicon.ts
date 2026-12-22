import { iconHostsOf } from "@/lib/site"

function faviconUrl(host: string): string {
  return `/_favicon/?pageUrl=${encodeURIComponent(`https://${host}/`)}&size=32`
}

/** A host no site has, whose icon is the browser's default globe. */
const UNKNOWN_HOST = "keyward.invalid"

async function faviconBytes(host: string): Promise<Uint8Array> {
  const response = await fetch(faviconUrl(host))
  return new Uint8Array(await response.arrayBuffer())
}

function sameBytes(first: Uint8Array, second: Uint8Array): boolean {
  return (
    first.length === second.length &&
    first.every((byte, index) => byte === second[index])
  )
}

// A popped-out window can browse thousands of sites. Keep only a few screens of results.
const MAX_ICONS = 256
type Icon = string | null
const icons = new Map<string, Icon | Promise<Icon>>()
let defaultIcon: Promise<Uint8Array> | undefined

/** Compare against the browser's default globe without requesting anything from a site. */
async function findIcon(host: string): Promise<Icon> {
  defaultIcon ??= faviconBytes(UNKNOWN_HOST).catch((error) => {
    defaultIcon = undefined
    throw error
  })
  const fallback = await defaultIcon
  for (const candidate of iconHostsOf(host))
    if (!sameBytes(await faviconBytes(candidate), fallback))
      return faviconUrl(candidate)
  return null
}

/** Undefined during a lookup. A settled miss (null) is a cache hit too. */
export function cachedFavicon(host: string): Icon | undefined {
  const entry = icons.get(host)
  return entry instanceof Promise ? undefined : entry
}

/** Share concurrent requests, then replace the promise with just the result. */
export function lookupFavicon(host: string): Promise<Icon> {
  const existing = icons.get(host)
  if (existing !== undefined) return Promise.resolve(existing)
  if (icons.size >= MAX_ICONS) {
    const oldest = icons.keys().next().value
    if (oldest !== undefined) icons.delete(oldest)
  }
  const request = findIcon(host).then(
    (icon) => {
      if (icons.get(host) === request) icons.set(host, icon)
      return icon
    },
    () => {
      if (icons.get(host) === request) icons.delete(host)
      return null
    },
  )
  icons.set(host, request)
  return request
}
