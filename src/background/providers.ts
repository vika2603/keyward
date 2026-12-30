import { type LookupTrace, summarizeVaults } from "@/lib/diagnostics"
import { loginTools, toolKey } from "@/lib/login-tools"
import type {
  PasskeyCreateRequest,
  PasskeyDescriptor,
  PasskeyGetRequest,
} from "@/lib/passkeys/types"
import type { SecurityAuditReport } from "@/lib/providers/audit"
import {
  type FrameRef,
  type ListOptions,
  type LoginSummary,
  type SearchResults,
  VaultError,
  type VaultInfo,
  type VaultProvider,
} from "@/lib/providers/types"
import { getSettings, siteSettingsFor } from "@/lib/settings"
import { instrument, parentArg, traceStep } from "@/lib/trace-method"
import type { VaultView } from "./api"
import { matchPage, VaultQueries } from "./match-trace"
import { withSitePins } from "./site-pins"

/**
 * The vaults a site may use: those its rules name, by ID or by their provider's kind, or all of
 * them when `allowed` is null.
 */
export function vaultsAllowed(
  vaults: VaultInfo[],
  allowed: readonly string[] | null,
): VaultInfo[] {
  if (!allowed) return vaults
  return vaults.filter(
    (vault) => allowed.includes(vault.id) || allowed.includes(vault.kind),
  )
}

/** The vaults of `vaults` that a page may use, after the vaults its site rules name. */
async function siteVaults(
  vaults: VaultInfo[],
  page: URL,
  trace?: LookupTrace,
): Promise<VaultInfo[]> {
  const settings = siteSettingsFor(await getSettings(), page.hostname)
  const selected = vaultsAllowed(vaults, settings.vaults)
  if (trace) {
    trace.result.siteEnabled = settings.enabled
    trace.result.configured = vaults.length
    trace.result.excluded = vaults.length - selected.length
    trace.result.queried = selected.filter(
      (vault) => vault.status === "ready",
    ).length
  }
  return selected
}

/** A vault whose listing failed: locked when it was locked meanwhile, else shown with the error. */
function failedView(vault: VaultInfo, error: unknown): VaultView {
  if (error instanceof VaultError && error.code === "locked")
    return { ...vault, status: "locked", logins: [] }
  return {
    ...vault,
    logins: [],
    error: error instanceof Error ? error.message : String(error),
    ...(error instanceof VaultError ? { errorCode: error.code } : {}),
  }
}

/** A provider's vaults with what its methods say they can do. */
async function vaultsOf(provider: VaultProvider): Promise<VaultInfo[]> {
  const keepsFolders = typeof provider.createFolder === "function"
  return (await provider.vaults()).map((vault) => ({ ...vault, keepsFolders }))
}

/** All providers behind one lookup by vault ID; vaults are listed in the order of their providers. */
export class Providers {
  constructor(private readonly all: readonly VaultProvider[]) {}

  providerOf(vaultId: string): VaultProvider {
    const provider = this.all.find((candidate) => candidate.ownsVault(vaultId))
    if (!provider) throw new VaultError("Unknown vault", "unknownVault")
    return provider
  }

  async vaults(): Promise<VaultInfo[]> {
    return (
      await Promise.all(this.all.map((provider) => vaultsOf(provider)))
    ).flat()
  }

  /** Vaults a page may use, after the vaults its site rules name. */
  async vaultsForPage(page: URL, trace?: LookupTrace): Promise<VaultInfo[]> {
    return siteVaults(await this.vaults(), page, trace)
  }

  async vault(vaultId: string): Promise<VaultInfo> {
    const vault = (await this.vaults()).find(
      (candidate) => candidate.id === vaultId,
    )
    if (!vault) throw new VaultError("Unknown vault", "unknownVault")
    return vault
  }

  /** Every vault with the logins it has for the page; a vault that fails is shown without logins. */
  @instrument(matchPage)
  async loginsForPage(
    page: URL | null,
    options?: ListOptions,
    _parentId?: number,
    trace?: LookupTrace,
  ): Promise<VaultView[]> {
    const queries = new VaultQueries(trace?.id)
    const views = await this.listForPage(
      page,
      (provider, vaultId, url) =>
        queries.lookup(provider, vaultId, url, options),
      trace,
    )
    if (!page) return views
    return withSitePins(
      await Promise.all(
        views.map((view) => this.withLockedLogins(view, page, trace?.id)),
      ),
      page.hostname,
    )
  }

  /** A vault that is not open, marked when it can tell that it keeps logins for the page. */
  private async withLockedLogins(
    view: VaultView,
    page: URL,
    parentId?: number,
  ): Promise<VaultView> {
    const provider = this.providerOf(view.id)
    if (view.status !== "locked" || !provider.keepsLoginsFor) return view
    const keeps = await provider
      .keepsLoginsFor(view.id, page, ...parentArg(parentId))
      .catch(() => false)
    return keeps ? { ...view, keepsPageLogins: true } : view
  }

  /** Every vault with the logins that give one-time codes for the page. */
  @traceStep("providers.codeLoginsForPage", {
    parent: 2,
    result: summarizeVaults,
  })
  async codeLoginsForPage(
    page: URL,
    frame: FrameRef,
    parentId?: number,
  ): Promise<VaultView[]> {
    return withSitePins(
      await this.listForPage(page, (provider, vaultId, url) =>
        provider.codeLogins(vaultId, url, frame, ...parentArg(parentId)),
      ),
      page.hostname,
    )
  }

  /** A selected vault ID or provider kind narrows both logins and notes before any search runs. */
  async search(
    query: string,
    scope: string | null = null,
    parentId?: number,
  ): Promise<VaultView[]> {
    const queries = new VaultQueries(parentId)
    return this.listEach(
      vaultsAllowed(await this.vaults(), scope === null ? null : [scope]),
      (provider, vaultId) => queries.search(provider, vaultId, query),
    )
  }

  /** Every item of each ready vault whose provider can list a whole vault. */
  @traceStep("providers.allItems", { parent: 0, result: summarizeVaults })
  async allItems(parentId?: number): Promise<VaultView[]> {
    const ready = (await this.vaults()).filter(
      (vault) => vault.status === "ready",
    )
    const listed = ready.flatMap((vault) => {
      const provider = this.providerOf(vault.id)
      const listAll = provider.allItems?.bind(provider)
      return listAll ? [{ vault, listAll }] : []
    })
    return withLabels(
      await Promise.all(
        listed.map(async ({ vault, listAll }): Promise<VaultView> => {
          try {
            const items = await listAll(vault.id, ...parentArg(parentId))
            return {
              ...vault,
              logins: items.logins,
              notes: items.notes,
              groups: items.groups,
              trashed: items.trashed,
              archived: items.archived,
            }
          } catch (error) {
            return failedView(vault, error)
          }
        }),
      ),
    )
  }

  /** Ready vaults that can store a new secure note. */
  async noteTargets(): Promise<VaultInfo[]> {
    const ready = await this.savable()
    return ready.filter((vault) => this.providerOf(vault.id).saveNote)
  }

  private async listForPage(
    page: URL | null,
    list: (
      provider: VaultProvider,
      vaultId: string,
      page: URL,
    ) => Promise<LoginSummary[]>,
    trace?: LookupTrace,
  ): Promise<VaultView[]> {
    if (!page)
      return (await this.vaults()).map((vault) => ({ ...vault, logins: [] }))
    return this.listEach(
      await this.vaultsForPage(page, trace),
      async (provider, vaultId) => ({
        logins: await list(provider, vaultId, page),
      }),
    )
  }

  private async listEach(
    vaults: VaultInfo[],
    list: (provider: VaultProvider, vaultId: string) => Promise<SearchResults>,
  ): Promise<VaultView[]> {
    return withLabels(
      await Promise.all(
        vaults.map(async (vault) => {
          if (vault.status !== "ready") return { ...vault, logins: [] }
          try {
            return {
              ...vault,
              ...(await list(this.providerOf(vault.id), vault.id)),
            }
          } catch (error) {
            return failedView(vault, error)
          }
        }),
      ),
    )
  }

  /** Vaults a new login can be saved to right now. */
  async savable(): Promise<VaultInfo[]> {
    return (await this.vaults()).filter((vault) => vault.status === "ready")
  }

  /** Only providers that manage their own sessions follow Keyward's idle and screen locks. */
  get idleLocks() {
    return this.all.flatMap((provider) => provider.idleLock ?? [])
  }

  async syncAll(parentId?: number): Promise<void> {
    await Promise.all(this.all.map((provider) => provider.syncAll?.(parentId)))
  }

  /** Combine findings without exchanging passwords or digests between providers. */
  @traceStep("providers.securityAudit", {
    parent: 0,
    result: (report: SecurityAuditReport) => ({ checks: report.totalChecked }),
  })
  async securityAudit(parentId?: number): Promise<SecurityAuditReport> {
    const reports = await Promise.all(
      this.all.flatMap(
        (provider) => provider.securityAudit?.(...parentArg(parentId)) ?? [],
      ),
    )
    return {
      weak: reports.flatMap((report) => report.weak),
      reused: reports.flatMap((report) => report.reused),
      insecureHttp: reports.flatMap((report) => report.insecureHttp),
      conflicts: reports.flatMap((report) => report.conflicts),
      totalChecked: reports.reduce(
        (total, report) => total + report.totalChecked,
        0,
      ),
    }
  }

  async hasPasskeyAccounts(): Promise<boolean> {
    const configured = await Promise.all(
      this.all.map((provider) => provider.webAuthn?.hasConfiguredAccounts()),
    )
    return configured.some(Boolean)
  }

  /** Keep each provider's search within its own site-allowed vaults. */
  private async passkeySources(page: URL) {
    const { vaults } = siteSettingsFor(await getSettings(), page.hostname)
    return Promise.all(
      this.all.flatMap((provider) => {
        const webAuthn = provider.webAuthn
        if (!webAuthn) return []
        return provider.vaults().then((available) => ({
          webAuthn,
          within: vaultsAllowed(available, vaults),
        }))
      }),
    )
  }

  @traceStep("providers.passkeysForPage", {
    parent: 3,
    result: (found: { passkeys: unknown[]; lockedVaults: unknown[] }) => ({
      passkeys: found.passkeys.length,
      locked: found.lockedVaults.length,
    }),
  })
  async passkeysForPage(
    page: URL,
    rpId: string,
    allowed: readonly PasskeyDescriptor[],
    parentId?: number,
  ) {
    const sources = await this.passkeySources(page)
    const results = await Promise.all(
      sources.flatMap(({ webAuthn, within }) =>
        within.length
          ? webAuthn.passkeysForRp(
              rpId,
              allowed,
              within,
              ...parentArg(parentId),
            )
          : [],
      ),
    )
    return {
      passkeys: results.flatMap((result) => result.passkeys),
      lockedVaults: results.flatMap((result) => result.lockedVaults),
    }
  }

  @traceStep("providers.passkeySaveTargets", {
    parent: 1,
    result: (found: { saveTargets: unknown[]; lockedVaults: unknown[] }) => ({
      saveTargets: found.saveTargets.length,
      locked: found.lockedVaults.length,
    }),
  })
  async passkeySaveTargets(page: URL, parentId?: number) {
    const sources = await this.passkeySources(page)
    const results = await Promise.all(
      sources.flatMap(({ webAuthn, within }) =>
        within.length
          ? webAuthn.passkeySaveTargets(page, within, ...parentArg(parentId))
          : [],
      ),
    )
    return {
      saveTargets: results.flatMap((result) => result.saveTargets),
      lockedVaults: results.flatMap((result) => result.lockedVaults),
    }
  }

  /** Recheck site access at the moment the user approves the operation. */
  private async passkeyTarget(page: URL, vaultId: string) {
    const provider = this.providerOf(vaultId)
    const webAuthn = provider.webAuthn
    if (!webAuthn) throw new VaultError("Unknown vault", "unknownVault")
    const within = await siteVaults(await provider.vaults(), page)
    if (!within.some((vault) => vault.id === vaultId))
      throw new VaultError("Unknown vault", "unknownVault")
    return { webAuthn, within }
  }

  @traceStep("providers.signPasskey", { parent: 5 })
  async signPasskey(
    page: URL,
    vaultId: string,
    loginId: string,
    credentialId: string,
    request: PasskeyGetRequest,
    parentId?: number,
  ) {
    const { webAuthn, within } = await this.passkeyTarget(page, vaultId)
    return webAuthn.signPasskey(
      vaultId,
      loginId,
      credentialId,
      request,
      within,
      ...parentArg(parentId),
    )
  }

  @traceStep("providers.createPasskey", { parent: 4 })
  async createPasskey(
    page: URL,
    vaultId: string,
    loginId: string | null,
    request: PasskeyCreateRequest,
    parentId?: number,
  ) {
    const { webAuthn, within } = await this.passkeyTarget(page, vaultId)
    return webAuthn.createPasskey(
      vaultId,
      loginId,
      request,
      within,
      ...parentArg(parentId),
    )
  }

  async lockAll(parentId?: number): Promise<void> {
    await Promise.all(
      this.all.map((provider) => provider.lockAll(...parentArg(parentId))),
    )
  }
}

async function withLabels(views: VaultView[]) {
  const saved = await loginTools.getValue()
  if (!Object.keys(saved).length) return views
  return Promise.all(
    views.map(async (view) => {
      if (!view.logins.length) return view
      const logins = await Promise.all(
        view.logins.map(async (login) => {
          const label = saved[await toolKey(view.id, login.id)]
          return label
            ? { ...login, nickname: label.nickname, color: label.color }
            : login
        }),
      )
      return { ...view, logins }
    }),
  )
}
