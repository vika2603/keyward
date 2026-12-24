import type { Settings } from "@/lib/settings"
import type { ExtensionHarness } from "./harness"
import type { MockBitwardenServer } from "./mock-bitwarden"

/** Vault IDs of the two seeded Bitwarden accounts, as settings name them. */
export interface TwoVaults {
  first: string
  second: string
}

/** A Bitwarden account to seed: its server, with the vault it holds now, and its name. */
interface SeededAccount {
  server: MockBitwardenServer
  name: string
  unlocked?: boolean
}

interface ExtensionStorageArea {
  get(keys: string | string[] | null): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
}

interface ExtensionStorageGlobal {
  chrome: {
    storage: { local: ExtensionStorageArea; session: ExtensionStorageArea }
  }
}

/**
 * Seeds two accounts, unlocked unless they say otherwise, one on each mock server, listed first and
 * second, with the vault each server holds. The harness seeds one account and clears storage first,
 * so the second account's storage is read back after seeding it and added beside the first one's.
 * The settings `settingsFor` returns are written over the harness's defaults.
 */
export async function seedTwoVaults(
  extension: ExtensionHarness,
  first: SeededAccount,
  second: SeededAccount,
  settingsFor: (vaults: TwoVaults) => Partial<Settings> = () => ({}),
): Promise<TwoVaults> {
  const secondAccountId = await extension.seedBitwarden(second)
  const secondAccountStorage = await extension.serviceWorker.evaluate(
    async () => {
      const { storage } = (globalThis as unknown as ExtensionStorageGlobal)
        .chrome
      const [local, session] = await Promise.all([
        storage.local.get(null),
        storage.session.get(null),
      ])
      return {
        local: Object.fromEntries(
          Object.entries(local).filter(([key]) => key.startsWith("bitwarden.")),
        ),
        session: Object.fromEntries(
          Object.entries(session).filter(([key]) =>
            key.startsWith("bitwarden."),
          ),
        ),
      }
    },
  )

  const firstAccountId = await extension.seedBitwarden(first)
  const vaults: TwoVaults = {
    first: `bitwarden:${firstAccountId}`,
    second: `bitwarden:${secondAccountId}`,
  }
  await extension.serviceWorker.evaluate(
    async ({ added, caseSettings }) => {
      const { storage } = (globalThis as unknown as ExtensionStorageGlobal)
        .chrome
      const stored = await storage.local.get(["bitwarden.accounts", "settings"])
      const accounts = [
        stored["bitwarden.accounts"],
        added.local["bitwarden.accounts"],
      ].flatMap((list) => (Array.isArray(list) ? list : []))
      await storage.session.set(added.session)
      await storage.local.set({
        ...added.local,
        "bitwarden.accounts": accounts,
        settings: Object.assign({}, stored.settings, caseSettings),
        "sources.changedAt": Date.now(),
      })
    },
    { added: secondAccountStorage, caseSettings: settingsFor(vaults) },
  )
  return vaults
}
