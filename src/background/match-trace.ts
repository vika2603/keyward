import { localActivity } from "@/lib/activity-details"
import {
  type ActivityStats,
  type Diagnostics,
  summarizeVaults,
} from "@/lib/diagnostics"
import type {
  ListOptions,
  LoginSummary,
  SearchResults,
  VaultInfo,
  VaultProvider,
} from "@/lib/providers/types"
import type { SiteSettings } from "@/lib/settings"
import type { VaultView } from "./api"
import { errorCode } from "./error-code"
import { instrument, type MethodTrace } from "./trace-method"

type LookupArgs = [
  provider: VaultProvider,
  ...Parameters<VaultProvider["logins"]>,
]

/** One site lookup, with an independent child for each provider that actually ran. */
export class MatchTrace {
  private readonly span
  private readonly counts: ActivityStats = { queried: 0 }

  constructor(
    private readonly journal: Diagnostics,
    page: URL,
    options?: ListOptions,
    parentId?: number,
  ) {
    const address = localActivity.page(page)
    this.span = journal.begin({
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
    })
  }

  get id() {
    return this.span?.id
  }

  selection(
    settings: SiteSettings,
    configured: number,
    selected: readonly VaultInfo[],
  ) {
    this.counts.siteEnabled = settings.enabled
    this.counts.configured = configured
    this.counts.excluded = configured - selected.length
    this.counts.queried = selected.filter(
      (vault) => vault.status === "ready",
    ).length
  }

  private observeLookup(
    ...[provider, vaultId, page, options]: LookupArgs
  ): MethodTrace<LookupArgs, LoginSummary[]> {
    const address = localActivity.page(page)
    return {
      journal: this.journal,
      activity: {
        channel: "match",
        source: provider.kind,
        operation: "vault.lookup",
        host: address?.host,
        parentId: this.span?.id,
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
        // Local metadata for the selected site only. Passive toolbar reads stay aggregate-only.
        ...(!options?.passive && {
          matchedLogins: logins.slice(0, 25).map(({ username, host }) => ({
            username: username.slice(0, 256),
            host: localActivity.host(host),
          })),
        }),
      }),
    }
  }

  @instrument(MatchTrace.prototype.observeLookup)
  lookup(
    provider: VaultProvider,
    vaultId: string,
    page: URL,
    options?: ListOptions,
  ) {
    return provider.logins(vaultId, page, options)
  }

  finish(views: readonly VaultView[]) {
    const result = { ...this.counts, ...summarizeVaults(views) }
    this.span?.finish({ status: result.failed ? "error" : "ok", result })
  }

  fail(error: unknown) {
    this.span?.finish({
      status: "error",
      error: errorCode(error),
      result: this.counts,
    })
  }
}

type SearchArgs = [
  provider: VaultProvider,
  ...Parameters<VaultProvider["search"]>,
]

/** The popup request owns the query. Each ready vault contributes only its own counters. */
export class SearchTrace {
  constructor(
    private readonly journal: Diagnostics,
    private readonly parentId: number,
  ) {}

  private observeSearch(
    ...[provider, vaultId, query]: SearchArgs
  ): MethodTrace<SearchArgs, SearchResults> {
    return {
      journal: this.journal,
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
        return {
          result: { ...result, logins, notes, matches: logins + notes },
        }
      },
    }
  }

  @instrument(SearchTrace.prototype.observeSearch)
  search(
    provider: VaultProvider,
    ...args: Parameters<VaultProvider["search"]>
  ) {
    return provider.search(...args)
  }
}
