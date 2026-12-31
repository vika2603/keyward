import { vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  APPLE_TRAITS,
  AppleProvider,
} from "@/lib/providers/apple/apple-provider"
import {
  BITWARDEN_TRAITS,
  BitwardenProvider,
} from "@/lib/providers/bitwarden/bitwarden-provider"
import {
  bitwardenAccount,
  passwordsAccount,
} from "@/lib/providers/test-support"
import type {
  CodeSetup,
  Credential,
  ExistingLogin,
  LoginDetails,
  LoginSummary,
  OneTimeCode,
  ProviderKind,
  VaultInfo,
  VaultProvider,
  VaultTraits,
} from "@/lib/providers/types"
import type { SiteBehavior, SiteEntry } from "@/lib/site-rules"
import type { NamedProviders } from "./handlers"
import type { Providers } from "./providers"

/** The traits the real provider of `kind` declares, for fake providers standing in for it. */
export function traitsOf(kind: ProviderKind): VaultTraits {
  return kind === "apple" ? APPLE_TRAITS : BITWARDEN_TRAITS
}

/** URLs of frames, keyed by "tabId:frameId", which the mocked `frameUrl` reads. */
export const frames = new Map<string, string>()

export function setFrame(tabId: number, frameId: number, url: string): void {
  frames.set(`${tabId}:${frameId}`, url)
}

/** Resets the fake browser, the frames the page stand-in knows and the calls of every mock. */
export function resetBackground(): void {
  fakeBrowser.reset()
  frames.clear()
  vi.clearAllMocks()
}

type MenuClick = (
  info: { menuItemId: string; frameId?: number },
  tab?: { id?: number; url?: string },
) => unknown

/** A context menu as the code under test created it. */
interface CreatedMenu {
  id: string
  parentId?: string
  title?: string
  type?: string
  enabled?: boolean
  visible?: boolean
  contexts?: string[]
}

/**
 * Gives the fake browser the context menu functions it leaves out. `created` lists the menus made
 * since, as later updates left them; `click` reports a click to the listener registered last, as
 * the browser would.
 */
export function fakeContextMenus(): {
  created: CreatedMenu[]
  click: MenuClick
} {
  const created: CreatedMenu[] = []
  let listener: MenuClick = () => {}
  const menus = fakeBrowser.contextMenus as unknown as Record<string, unknown>
  menus.create = vi.fn((properties: CreatedMenu, done?: () => void) => {
    created.push(properties)
    done?.()
  })
  menus.update = vi.fn(async (id: string, changes: Partial<CreatedMenu>) => {
    const updated = created.findLast((menu) => menu.id === id)
    if (updated) Object.assign(updated, changes)
  })
  menus.removeAll = vi.fn(async () => {
    created.length = 0
  })
  menus.remove = vi.fn(async () => {})
  menus.onClicked = {
    addListener: (added: MenuClick) => {
      listener = added
    },
  }
  return {
    created,
    click: (...click) => listener(...click),
  }
}

/** The site example.com, setting `behavior` itself and leaving the rest to the settings. */
export function siteEntry(
  behavior: SiteBehavior,
  entry: Partial<SiteEntry> = {},
): SiteEntry {
  return { site: "example.com", rules: [], behavior, ...entry }
}

/** A stand-in for the `./page` module; tests pass it to `vi.mock`. */
/** The ID of a frame's document: another address set for the frame stands for another document. */
function documentIdOf(tabId: number, frameId: number): string | null {
  const url = frames.get(`${tabId}:${frameId}`)
  return url ? `${tabId}:${frameId} ${url}` : null
}

export const pageModule = {
  frameUrl: vi.fn(async (tabId: number, frameId: number) => {
    const url = frames.get(`${tabId}:${frameId}`)
    return url ? new URL(url) : null
  }),
  frameDocument: vi.fn(async (tabId: number, frameId: number) => {
    const url = frames.get(`${tabId}:${frameId}`)
    const documentId = documentIdOf(tabId, frameId)
    return url && documentId ? { page: new URL(url), documentId } : null
  }),
  /** Rejects, as the browser does, once no frame of the tab shows the document any more. */
  sendToDocument: vi.fn(
    async (tabId: number, documentId: string, _message: unknown) => {
      const shown = [...frames.keys()].some(
        (key) =>
          key.startsWith(`${tabId}:`) &&
          documentIdOf(tabId, Number(key.split(":")[1])) === documentId,
      )
      if (!shown)
        throw new Error(
          "Could not establish connection. Receiving end does not exist.",
        )
      return undefined as unknown
    },
  ),
  sendToFrame: vi.fn(
    async (_tabId: number, _frameId: number, _message: unknown) =>
      undefined as unknown,
  ),
  activeTab: vi.fn(),
  webPage: (url: string | undefined) => (url ? new URL(url) : null),
}

export interface FakeVault {
  info: VaultInfo
  existing?: ExistingLogin | null
  /** Optional custom matcher for multi-account tests; falls back to `existing`. */
  findExisting?: (
    page: URL,
    username: string,
    password: string,
  ) => ExistingLogin | null
  credential?: Credential
  /**
   * The user name the vault gives for any login without asking the user, as Passwords does; a
   * vault without it gives a user name only with the password.
   */
  username?: string
  /** What the vault tells about any login; it tells nothing when left out. */
  details?: LoginDetails
  /** Logins listed for any page while the vault is ready. */
  logins?: LoginSummary[]
  /** Whether the vault stores logins for any address; true when left out. */
  canSave?: boolean
  /** Whether the user told the vault never to save logins for the site. */
  refusesSaving?: boolean
  /** Logins with one-time codes listed for any page. */
  codeLogins?: LoginSummary[]
  code?: OneTimeCode
  /** How the vault takes an authenticator key; it takes none when left out. */
  codeSetup?: CodeSetup
}

/** Record writes for both single-item and batch transfers. */
export function transferWrites() {
  return {
    save: vi.fn<VaultProvider["save"]>(async () => {}),
    saveNote: vi.fn<NonNullable<VaultProvider["saveNote"]>>(async () => {}),
    remove: vi.fn<NonNullable<VaultProvider["remove"]>>(async () => {}),
    update: vi.fn<VaultProvider["update"]>(async (_vaultId, loginId) => ({
      loginId,
      confirmed: true,
    })),
  }
}

/** Providers with fixed vaults; each vault answers from its fake and records saves. */
export function fakeProviders(...fixtures: (FakeVault | VaultInfo)[]) {
  return liveProviders(
    fixtures.map((vault) => ("info" in vault ? vault : { info: vault })),
  )
}

/** Keep the original array so a test can replace a vault when it unlocks. */
export function liveProviders(vaults: FakeVault[]) {
  const calls = {
    save: vi.fn(),
    update: vi.fn(),
    credential: vi.fn(),
    username: vi.fn(),
    oneTimeCode: vi.fn(),
    setUpCode: vi.fn(),
  }
  const usernameOf = (vault: FakeVault): VaultProvider["username"] => {
    const { username } = vault
    if (username === undefined) return undefined
    return async (...args) => {
      calls.username(...args)
      return username
    }
  }
  const providerFor = (vault: FakeVault): VaultProvider => ({
    kind: vault.info.kind,
    traits: traitsOf(vault.info.kind),
    ownsVault: (vaultId) => vaultId === vault.info.id,
    vaults: async () => [vault.info],
    logins: async () => vault.logins ?? [],
    search: async () => ({ logins: [] }),
    credential: async (...args) => {
      await calls.credential(...args)
      if (!vault.credential) throw new Error("no credential")
      return vault.credential
    },
    username: usernameOf(vault),
    details: async () => {
      if (!vault.details) throw new Error("no details")
      return vault.details
    },
    codeLogins: async () => vault.codeLogins ?? [],
    oneTimeCode: async (...args) => {
      calls.oneTimeCode(...args)
      if (!vault.code) throw new Error("no code")
      return vault.code
    },
    canSave: () => vault.canSave ?? true,
    codeSetup: () => vault.codeSetup ?? null,
    setUpCode: async (...args) => {
      calls.setUpCode(...args)
    },
    refusesSaving: async () => vault.refusesSaving ?? false,
    save: async (...args) => {
      await calls.save(...args)
    },
    update: async (...args) => {
      calls.update(...args)
      return { loginId: args[1], confirmed: true }
    },
    findExisting: async (_vaultId, page, username, password) =>
      vault.findExisting
        ? vault.findExisting(page, username, password)
        : (vault.existing ?? null),
    lock: async () => {},
    lockAll: async () => {},
  })
  const byId = new Map(
    vaults.map((vault) => [vault.info.id, providerFor(vault)]),
  )
  const loginsForPage = async () =>
    vaults.map((vault) => ({
      ...vault.info,
      logins: vault.info.status === "ready" ? (vault.logins ?? []) : [],
    }))
  const providers = {
    vaultsForPage: async () => vaults.map((vault) => vault.info),
    loginsForPage,
    codeLoginsForPage: async () =>
      vaults.map((vault) => ({
        ...vault.info,
        logins: vault.info.status === "ready" ? (vault.codeLogins ?? []) : [],
      })),
    vaults: async () => vaults.map((vault) => vault.info),
    savable: async () =>
      vaults
        .map((vault) => vault.info)
        .filter((info) => info.status === "ready"),
    vault: async (id: string) => {
      const found = vaults.find((vault) => vault.info.id === id)
      if (!found) throw new Error("unknown vault")
      return found.info
    },
    providerOf: (id: string) => {
      const provider = byId.get(id)
      if (!provider) throw new Error("unknown vault")
      return provider
    },
  } as unknown as Providers
  return { providers, calls }
}

/**
 * The named providers for tests of other requests. Neither reaches a helper, a server or the
 * vault crypto until one of its own requests asks it to.
 */
export function idleNamedProviders(): NamedProviders {
  return {
    apple: new AppleProvider(),
    bitwarden: new BitwardenProvider(() =>
      Promise.reject(new Error("These tests load no vault crypto")),
    ),
  }
}

export const appleVault = passwordsAccount()

export const accountVault = bitwardenAccount(
  "bitwarden:a",
  "someone@example.com",
)
