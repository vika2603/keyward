import { isRecord } from "@/lib/guards"
import { serialQueue } from "@/lib/serial-queue"
import type { ListOptions } from "../types"
import {
  type CodeEntry,
  codeEntryOf,
  type Entry,
  entryOf,
  TOTP_SOURCE,
} from "./listing"
import type { HelperCommands } from "./protocol-commands"
import {
  entriesOf,
  entrySlots,
  isLoginEntry,
  isNeverSavedEntry,
} from "./protocol-replies"

/**
 * How long a listing still tells which logins belong to a page. A login is chosen from a list the
 * helper gave moments ago, and asking for it again would only hold up the Touch ID prompt.
 */
const RECENT_LISTING_MS = 60_000

export interface ListingOptions {
  /** Takes the reply of the last minute, if there is one, to check a login it may have offered. */
  recent?: boolean
  trace?: ListOptions["trace"]
}

type CountKey =
  | "listed"
  | "invalidEntries"
  | "neverSavedEntries"
  | "emptyUsernames"
interface Observation {
  enabled: boolean
  counts?: Record<CountKey, number>
}

function countListing(
  observation: Observation,
  trace: ListingOptions["trace"],
) {
  if (!trace || !observation.counts) return
  const { counts } = observation
  for (const key of Object.keys(counts) as CountKey[])
    trace.result[key] = Number(trace.result[key] ?? 0) + counts[key]
}

interface SentListing<T> {
  observation: Observation
  result: Promise<T>
  /** When the reply came; null while it is on its way. */
  answeredAt: number | null
}

function isRecent({ answeredAt }: SentListing<unknown>): boolean {
  return answeredAt !== null && Date.now() - answeredAt < RECENT_LISTING_MS
}

/** What the helper lists for a host. */
export interface SiteListing {
  logins: Entry[]
  /** Whether the user chose in the Passwords app never to save passwords for the site. */
  neverSaved: boolean
}

/** Login and code listings from one Helper session. */
export class HelperListings {
  /**
   * Apple's extension does not rely on the helper echoing the frame ID of a code listing, so code
   * listings go one at a time.
   */
  private readonly codeListings = serialQueue()
  /** Cache only parsed metadata. A raw reply can also contain passwords or codes. */
  private readonly logins = new Map<string, SentListing<SiteListing>>()
  private readonly codes = new Map<string, SentListing<CodeEntry[]>>()

  constructor(private readonly commands: HelperCommands) {}

  clear() {
    this.logins.clear()
    this.codes.clear()
  }

  /**
   * Sends a listing, or shares the reply of the same one on its way: a page's code field, its menu
   * and the toolbar ask for the page's codes at once when pairing ends.
   */
  private async list<T>(
    listings: Map<string, SentListing<T>>,
    request: string,
    options: ListingOptions,
    send: (observation: Observation) => Promise<T>,
  ): Promise<T> {
    const latest = listings.get(request)
    const detail = options.trace?.detail
    const kind = listings === this.logins ? "login" : "code"
    if (
      latest?.answeredAt === null ||
      (options.recent && latest && isRecent(latest))
    ) {
      detail?.log(latest.answeredAt === null ? "apple.join" : "apple.cached", {
        kind,
      })
      if (latest.answeredAt === null && options.trace) {
        const { result } = options.trace
        result.sharedRequests = Number(result.sharedRequests ?? 0) + 1
        // A traced caller may join a request that started before recording.
        latest.observation.enabled = true
      }
      const result = await latest.result
      countListing(latest.observation, options.trace)
      return structuredClone(result)
    }
    for (const cache of [this.logins, this.codes]) {
      for (const [name, listing] of cache) {
        if (listing.answeredAt !== null && !isRecent(listing))
          cache.delete(name)
      }
    }
    detail?.log("apple.list", { kind })
    const observation = { enabled: !!options.trace }
    const listing: SentListing<T> = {
      result: send(observation),
      answeredAt: null,
      observation,
    }
    listings.set(request, listing)
    try {
      const result = await listing.result
      listing.answeredAt = Date.now()
      countListing(observation, options.trace)
      return structuredClone(result)
    } catch (error) {
      if (listings.get(request) === listing) listings.delete(request)
      throw error
    }
  }

  listLogins(host: string, options: ListingOptions): Promise<SiteListing> {
    return this.list(this.logins, host, options, async (observation) => {
      const reply = options.trace
        ? await this.commands.getLoginNamesForUrl(
            host,
            options.trace.id,
            options.trace.includeLoginLabels,
          )
        : await this.commands.getLoginNamesForUrl(host)
      const slots = entrySlots(reply)
      const entries = slots.filter(isRecord)
      const logins = entries
        .filter(isLoginEntry)
        .map((entry) => entryOf(entry, host))
      if (observation.enabled) {
        const listed = slots.length
        const neverSavedEntries = entries.filter(isNeverSavedEntry).length
        observation.counts = {
          listed,
          neverSavedEntries,
          invalidEntries: listed - logins.length - neverSavedEntries,
          emptyUsernames: logins.filter((login) => login.username === "")
            .length,
        }
      }
      return { logins, neverSaved: entries.some(isNeverSavedEntry) }
    })
  }

  listCodes(
    page: URL,
    enclosingFrames: string[],
    options: ListingOptions,
  ): Promise<CodeEntry[]> {
    const frameURLs = [page.href, ...enclosingFrames]
    const host = page.hostname
    return this.list(this.codes, frameURLs.join(" "), options, () =>
      this.codeListings(async () => {
        const reply = options.trace
          ? await this.commands.getOneTimeCodes(frameURLs, options.trace.id)
          : await this.commands.getOneTimeCodes(frameURLs)
        return entriesOf(reply)
          .filter((entry) => entry.source === TOTP_SOURCE)
          .map((entry) => codeEntryOf(entry, host))
      }),
    )
  }
}
