import { storage } from "wxt/utils/storage"
import { sha256, utf8 } from "@/lib/bytes"
import { serialQueue } from "@/lib/serial-queue"
import { rankSiteLogins } from "@/lib/settings"
import type { VaultView } from "./api"

export const pins = storage.defineItem<string[]>("local:sitePins", {
  fallback: [],
})
const write = serialQueue()

// Passwords embeds the username in its ID. Keep only a fingerprint on disk.
async function pinKey(host: string, vaultId: string, loginId: string) {
  return (
    await sha256(utf8(JSON.stringify([host, vaultId, loginId])))
  ).toBase64()
}
export function setPinned(
  host: string,
  vaultId: string,
  loginId: string,
  pinned: boolean,
) {
  return write(async () => {
    const key = await pinKey(host, vaultId, loginId)
    const next = (await pins.getValue()).filter((item) => item !== key)
    if (pinned) next.push(key)
    await pins.setValue(next)
  })
}

type Usage = { key: string; score: number; last: number }
const usage = storage.defineItem<Usage[]>("local:siteUsage", { fallback: [] })
const DAY = 86_400_000

// Halve the weight of old fills every two weeks so a new account can overtake an old one.
function weight(entry: Usage, now: number) {
  return entry.score * 0.5 ** (Math.max(0, now - entry.last) / (14 * DAY))
}

export function setSiteRanking(enabled: boolean) {
  return write(async () => {
    await rankSiteLogins.setValue(enabled)
    if (!enabled) await usage.removeValue()
  })
}

export function recordSiteUse(host: string, vaultId: string, loginId: string) {
  return write(async () => {
    if (!(await rankSiteLogins.getValue())) return
    const key = await pinKey(host, vaultId, loginId)
    const entries = await usage.getValue()
    const previous = entries.find((entry) => entry.key === key)
    const last = Date.now()
    const score = 1 + (previous ? weight(previous, last) : 0)
    const others = entries.filter(
      (entry) => entry.key !== key && last - entry.last < 90 * DAY,
    )
    await usage.setValue([{ key, score, last }, ...others.slice(0, 255)])
  })
}

/** Rank existing matches within each vault. Whole-vault browsing and search keep their own order. */
export async function withSitePins(
  views: VaultView[],
  host: string,
): Promise<VaultView[]> {
  const [pinned, enabled] = await Promise.all([
    pins.getValue(),
    rankSiteLogins.getValue(),
  ])
  const keys = new Set(pinned)
  const entries = enabled ? await usage.getValue() : []
  const now = Date.now()
  const scores = new Map(
    entries
      .filter((entry) => now - entry.last < 90 * DAY)
      .map((entry) => [entry.key, weight(entry, now)]),
  )
  const rankedViews = await Promise.all(
    views.map(async (vault) => {
      if (!vault.logins.length) return vault
      if (!keys.size && !scores.size)
        return {
          ...vault,
          logins: vault.logins.map((login) => ({ ...login, pinnedFor: host })),
        }
      const ranked = await Promise.all(
        vault.logins.map(async (login) => {
          const key = await pinKey(host, vault.id, login.id)
          return {
            login: { ...login, pinnedFor: host, pinned: keys.has(key) },
            score: scores.get(key) ?? 0,
          }
        }),
      )
      ranked.sort(
        (a, b) =>
          Number(b.login.pinned) - Number(a.login.pinned) || b.score - a.score,
      )
      return { ...vault, logins: ranked.map((entry) => entry.login) }
    }),
  )
  const hasPin = (view: VaultView) => view.logins.some((login) => login.pinned)
  return rankedViews.sort(
    (left, right) => Number(hasPin(right)) - Number(hasPin(left)),
  )
}
