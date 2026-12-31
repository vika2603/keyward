import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import type { VaultView } from "@/background/api"
import { bitwardenAccount } from "@/lib/providers/test-support"
import type {
  EditableLogin,
  LoginSummary,
  VaultInfo,
} from "@/lib/providers/types"
import { loadReopenableCache } from "./locked-vault"
import { newListPlace } from "./main/list-place"
import {
  itemDraftKey,
  loadEditDraft,
  saveEditDraft,
  saveNavigationState,
} from "./view-cache"

/** What the background reports for each vault; null makes `popup.state` fail. */
const background = vi.hoisted(() => ({
  vaults: [] as VaultView[] | null,
  requests: 0,
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string) => {
    if (type !== "popup.state") throw new Error(`Unexpected ${type}`)
    background.requests++
    if (!background.vaults) throw new Error("No response from the background")
    return { page: null, vaults: background.vaults }
  },
}))

const PERSONAL = bitwardenAccount("bitwarden:personal", "Personal")

const LOGIN: LoginSummary = {
  id: "login-1",
  title: "Example",
  username: "alice",
  host: "example.com",
}

const DRAFT: EditableLogin = {
  name: "Example",
  username: "alice",
  password: "{{SECRET_otafv8bh}}",
  uris: [],
  notes: "",
  totp: "",
  customFields: [],
}

function reporting(status: VaultInfo["status"]): VaultView[] {
  return [{ ...PERSONAL, status, logins: [] }]
}

async function closeOnEdit(): Promise<void> {
  await saveNavigationState(
    { name: "edit", vault: PERSONAL, login: LOGIN },
    "",
    newListPlace(),
  )
  await saveEditDraft(itemDraftKey(PERSONAL.id, LOGIN.id), DRAFT)
}

beforeEach(() => {
  fakeBrowser.reset()
  background.vaults = []
  background.requests = 0
})

describe("loadReopenableCache", () => {
  it("reopens an item view while its vault is unlocked", async () => {
    await closeOnEdit()
    background.vaults = reporting("ready")

    expect((await loadReopenableCache())?.view.name).toBe("edit")
    expect(await loadEditDraft(itemDraftKey(PERSONAL.id, LOGIN.id))).toEqual(
      DRAFT,
    )
  })

  it("drops the view and its drafts once the vault has locked", async () => {
    await closeOnEdit()
    background.vaults = reporting("locked")

    expect(await loadReopenableCache()).toBeNull()
    expect(await loadEditDraft(itemDraftKey(PERSONAL.id, LOGIN.id))).toBeNull()
  })

  it("drops the view of a vault that is gone", async () => {
    await closeOnEdit()
    background.vaults = []

    expect(await loadReopenableCache()).toBeNull()
  })

  it("does not reopen private drafts without a vault status", async () => {
    await closeOnEdit()
    background.vaults = null

    expect(await loadReopenableCache()).toBeNull()
    expect(await loadEditDraft(itemDraftKey(PERSONAL.id, LOGIN.id))).toEqual(
      DRAFT,
    )
  })

  it("reopens views of no single vault without asking", async () => {
    await saveNavigationState({ name: "generator" }, "", newListPlace())

    expect((await loadReopenableCache())?.view.name).toBe("generator")
    expect(background.requests).toBe(0)
  })
})
