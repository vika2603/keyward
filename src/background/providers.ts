import { loginTools, toolKey } from "@/lib/login-tools"
import {
  type FrameRef,
  type ListOptions,
  type LoginSummary,
  VaultError,
  type VaultInfo,
  type VaultProvider,
} from "@/lib/providers/types"
import { getSettings, siteSettingsFor } from "@/lib/settings"
import type { VaultView } from "./api"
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
export async function siteVaults(
  vaults: VaultInfo[],
  page: URL,
): Promise<VaultInfo[]> {
  const { vaults: allowed } = siteSettingsFor(
    await getSettings(),
    page.hostname,
  )
  return vaultsAllowed(vaults, allowed)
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
  async vaultsForPage(page: URL): Promise<VaultInfo[]> {
    return siteVaults(await this.vaults(), page)
  }

  async vault(vaultId: string): Promise<VaultInfo> {
    const vault = (await this.vaults()).find(
      (candidate) => candidate.id === vaultId,
    )
    if (!vault) throw new VaultError("Unknown vault", "unknownVault")
    return vault
  }

  /** Every vault with the logins it has for the page; a vault that fails is shown without logins. */
  async loginsForPage(
    page: URL | null,
    options?: ListOptions,
  ): Promise<VaultView[]> {
    const views = await this.listForPage(page, (provider, vaultId, url) =>
      provider.logins(vaultId, url, options),
    )
    if (!page) return views
    return withSitePins(
      await Promise.all(views.map((view) => this.withLockedLogins(view, page))),
      page.hostname,
    )
  }

  /** A vault that is not open, marked when it can tell that it keeps logins for the page. */
  private async withLockedLogins(
    view: VaultView,
    page: URL,
  ): Promise<VaultView> {
    const provider = this.providerOf(view.id)
    if (view.status !== "locked" || !provider.keepsLoginsFor) return view
    const keeps = await provider
      .keepsLoginsFor(view.id, page)
      .catch(() => false)
    return keeps ? { ...view, keepsPageLogins: true } : view
  }

  /** Every vault with the logins that give one-time codes for the page. */
  async codeLoginsForPage(page: URL, frame: FrameRef): Promise<VaultView[]> {
    return withSitePins(
      await this.listForPage(page, (provider, vaultId, url) =>
        provider.codeLogins(vaultId, url, frame),
      ),
      page.hostname,
    )
  }

  /** A selected vault ID or provider kind narrows both logins and notes before any search runs. */
  async search(
    query: string,
    scope: string | null = null,
  ): Promise<VaultView[]> {
    const views = await this.listEach(
      vaultsAllowed(await this.vaults(), scope === null ? null : [scope]),
      (provider, vaultId) => provider.search(vaultId, query),
    )
    return Promise.all(views.map((view) => this.withNotes(view, query)))
  }

  /** The view with the vault's notes that match the query, when the vault keeps notes. */
  private async withNotes(view: VaultView, query: string): Promise<VaultView> {
    const provider = this.providerOf(view.id)
    const searchable = view.status === "ready" && !view.error
    if (!searchable || !provider.searchNotes) return view
    try {
      return { ...view, notes: await provider.searchNotes(view.id, query) }
    } catch {
      // The logins already show; a failed note search leaves the notes out.
      return view
    }
  }

  /** Every item of each ready vault whose provider can list a whole vault. */
  async allItems(): Promise<VaultView[]> {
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
            const items = await listAll(vault.id)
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
  ): Promise<VaultView[]> {
    if (!page)
      return (await this.vaults()).map((vault) => ({ ...vault, logins: [] }))
    return this.listEach(await this.vaultsForPage(page), (provider, vaultId) =>
      list(provider, vaultId, page),
    )
  }

  private async listEach(
    vaults: VaultInfo[],
    list: (provider: VaultProvider, vaultId: string) => Promise<LoginSummary[]>,
  ): Promise<VaultView[]> {
    return withLabels(
      await Promise.all(
        vaults.map(async (vault) => {
          if (vault.status !== "ready") return { ...vault, logins: [] }
          try {
            return {
              ...vault,
              logins: await list(this.providerOf(vault.id), vault.id),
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

  async lockAll(): Promise<void> {
    await Promise.all(this.all.map((provider) => provider.lockAll()))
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
