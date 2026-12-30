import { localActivity } from "@/lib/activity-details"
import {
  type Diagnostics,
  diagnostics,
  type LookupTrace,
  summarizeVaults,
} from "@/lib/diagnostics"
import type {
  ListOptions,
  LoginSummary,
  SearchResults,
  VaultProvider,
} from "@/lib/providers/types"
import { instrument, type MethodTrace } from "@/lib/trace-method"
import type { VaultView } from "./api"

type PageArgs = [URL | null, ListOptions?, number?, LookupTrace?]

/** A page-less popup lists vaults without attempting to match a site. */
export function matchPage(
  ...[page, options, parentId]: PageArgs
): MethodTrace<PageArgs, VaultView[]> | undefined {
  if (!page) return
  const address = localActivity.page(page)
  return {
    activity: {
      channel: "match",
      source: "background",
      operation: "vault.match",
      host: address?.host,
      parentId,
      params: {
        ...(address && { url: address.url }),
        https: page.protocol === "https:",
        customPort: !!page.port,
        passive: !!options?.passive,
        withoutCodes: !!options?.withoutCodes,
      },
    },
    withTrace: (trace) => [page, options, parentId, trace],
    summarize: (views, counts) => {
      const result = { ...counts, ...summarizeVaults(views) }
      return result.failed ? { status: "error", result } : { result }
    },
  }
}

type LookupArgs = [VaultProvider, ...Parameters<VaultProvider["logins"]>]
type SearchArgs = [VaultProvider, ...Parameters<VaultProvider["search"]>]

function lookup(
  this: VaultQueries,
  ...[provider, vaultId, page, options]: LookupArgs
): MethodTrace<LookupArgs, LoginSummary[]> {
  const address = localActivity.page(page)
  return {
    activity: {
      channel: "match",
      source: provider.kind,
      operation: "vault.lookup",
      host: address?.host,
      parentId: this.parentId,
      params: {
        ...(address && { url: address.url }),
        passive: !!options?.passive,
        withoutCodes: !!options?.withoutCodes,
      },
    },
    withTrace: (trace) => {
      if (trace.detail && !options?.passive) trace.includeLoginLabels = true
      return [provider, vaultId, page, { ...options, trace }]
    },
    summarize: (logins, result) => ({
      result: { ...result, matches: logins.length },
      // Passive toolbar reads stay aggregate-only.
      ...(!options?.passive && {
        matchedLogins: logins.slice(0, 25).map(({ username, host }) => ({
          username: username.slice(0, 256),
          host: localActivity.host(host),
        })),
      }),
    }),
  }
}

function search(
  this: VaultQueries,
  ...[provider, vaultId, query]: SearchArgs
): MethodTrace<SearchArgs, SearchResults> {
  return {
    activity: {
      channel: "match",
      source: provider.kind,
      operation: "vault.search",
      parentId: this.parentId,
    },
    withTrace: (trace) => [provider, vaultId, query, trace],
    summarize: (items, result) => {
      const logins = items.logins.length
      const notes = items.notes?.length ?? 0
      return { result: { ...result, logins, notes, matches: logins + notes } }
    },
  }
}

/** Each parallel provider call has its own span and counters. */
export class VaultQueries {
  constructor(
    readonly parentId?: number,
    readonly journal: Diagnostics = diagnostics,
  ) {}

  @instrument(lookup, (self) => self.journal)
  lookup(
    provider: VaultProvider,
    ...args: Parameters<VaultProvider["logins"]>
  ) {
    return provider.logins(...args)
  }

  @instrument(search, (self) => self.journal)
  search(
    provider: VaultProvider,
    ...args: Parameters<VaultProvider["search"]>
  ) {
    return provider.search(...args)
  }
}
