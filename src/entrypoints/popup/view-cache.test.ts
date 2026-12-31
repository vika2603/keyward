import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { bitwardenAccount } from "@/lib/providers/test-support"
import { newListPlace } from "./main/list-place"
import {
  clearViewCache,
  deserializeListPlace,
  loadAddDraft,
  loadEditDraft,
  loadNoteDraft,
  loadViewCache,
  saveAddDraft,
  saveEditDraft,
  saveNavigationState,
  saveNoteDraft,
  VIEW_CACHE_TTL_MS,
} from "./view-cache"

beforeEach(() => {
  vi.useFakeTimers()
  fakeBrowser.reset()
})

describe("popup view cache", () => {
  it("does not write structured fields or overwrite a secure note draft", async () => {
    const draft = { name: "Memo", text: "existing", customFields: [] }
    await saveNoteDraft("new", draft)
    await saveNoteDraft("new", {
      ...draft,
      record: { kind: "sshKey", values: { privateKey: "test-only" } },
    })
    expect(await loadNoteDraft("new")).toEqual(draft)
  })
  it("persists and restores navigation state, query, and scroll position within TTL", async () => {
    const place = newListPlace()
    place.tab = "bitwarden"
    place.scrollTop = 240
    place.foldedSiteVaults = new Set(["bitwarden:a"])

    await saveNavigationState({ name: "generator" }, "bank", place)

    const loaded = await loadViewCache()
    expect(loaded).not.toBeNull()
    expect(loaded?.view).toEqual({ name: "generator" })
    expect(loaded?.query).toBe("bank")
    const restoredPlace = loaded ? deserializeListPlace(loaded.place) : null
    expect(restoredPlace?.tab).toBe("bitwarden")
    expect(restoredPlace?.scrollTop).toBe(240)
    expect([...(restoredPlace?.foldedSiteVaults ?? [])]).toEqual([
      "bitwarden:a",
    ])
  })

  it("hands a clear to the worker before waiting on storage and never reuses the search ID", async () => {
    const send = vi
      .spyOn(fakeBrowser.runtime, "sendMessage")
      .mockImplementation(async () => ({
        ok: false,
        code: "unsupported",
        error: "Older worker",
      }))
    try {
      const place = newListPlace()
      const main = { name: "main" } as const
      await saveNavigationState(main, "fixture", place)
      const searchId = (await loadViewCache())?.searchId
      expect(searchId).toEqual(expect.any(String))
      await saveNavigationState(main, "fixture search", place)
      expect((await loadViewCache())?.searchId).toBe(searchId)
      expect(send).not.toHaveBeenCalled()

      const saving = saveNavigationState(main, "", place)
      expect(send).toHaveBeenCalledExactlyOnceWith({
        keyward: 1,
        type: "popup.clearSearch",
        payload: { searchId },
      })
      await saving
      expect((await loadViewCache())?.query).toBe("")
      await saveNavigationState(main, "", place)
      expect(send).toHaveBeenCalledOnce()
      await saveNavigationState(main, "fixture search", place)
      const newer = (await loadViewCache())?.searchId
      expect(newer).not.toBe(searchId)
      await saveNavigationState(main, "fixture search", newListPlace())
      expect((await loadViewCache())?.searchId).not.toBe(newer)
    } finally {
      send.mockRestore()
    }
  })

  it("caches the selected item and account metadata without the rest of the library", async () => {
    const login = { id: "1", username: "alice", title: "Example" }
    const account = {
      ...bitwardenAccount("personal", "Me"),
      keepsFolders: true,
      labelLines: ["Me", "test"],
    } as const
    const vault = {
      ...account,
      labelLines: [...account.labelLines],
      logins: [login, { ...login, id: "2" }],
      notes: [{ id: "n", name: "Other" }],
      groups: {},
      archived: [],
      trashed: [],
    }
    await saveNavigationState(
      { name: "detail", vault, login },
      "example",
      newListPlace(),
    )
    const saved = (await fakeBrowser.storage.session.get("popup.viewCache"))[
      "popup.viewCache"
    ]
    expect(saved).toMatchObject({
      view: { name: "detail", vault: account, login },
    })
    expect((await loadViewCache())?.view).toEqual({
      name: "detail",
      vault: account,
      login,
    })
    for (const key of ["logins", "notes", "groups", "archived", "trashed"]) {
      expect(saved).not.toHaveProperty(["view", "vault", key])
    }
    expect(vault.logins).toHaveLength(2)
  })

  it("ignores ephemeral views like connect and httpAuth", async () => {
    const place = newListPlace()
    await saveNavigationState({ name: "httpAuth" }, "", place)
    expect(await loadViewCache()).toBeNull()
    await saveNavigationState({ name: "connect", kind: "bitwarden" }, "", place)
    expect(await loadViewCache()).toBeNull()
  })

  it("expires cached state after VIEW_CACHE_TTL_MS", async () => {
    await saveNavigationState({ name: "main" }, "github", newListPlace())
    vi.advanceTimersByTime(VIEW_CACHE_TTL_MS + 1)
    expect(await loadViewCache()).toBeNull()
  })

  it("retains and clears add, edit, and note form drafts", async () => {
    await saveAddDraft({
      site: "example.com",
      username: "alice",
      password: "secret",
      vaultId: "bitwarden:a",
      folderId: null,
      details: { name: "Example", notes: "", totp: "", customFields: [] },
    })
    await saveEditDraft("bitwarden:a:item-1", {
      name: "Edited",
      username: "alice",
      password: "pw",
      uris: [{ uri: "https://example.com", match: null }],
      notes: "draft note",
      totp: "",
      customFields: [],
    })
    await saveNoteDraft("new", {
      name: "Draft note",
      text: "hello",
      customFields: [],
    })

    expect((await loadAddDraft())?.username).toBe("alice")
    expect((await loadEditDraft("bitwarden:a:item-1"))?.notes).toBe(
      "draft note",
    )
    expect((await loadNoteDraft("new"))?.text).toBe("hello")

    await clearViewCache()
    expect(await loadAddDraft()).toBeNull()
    expect(await loadEditDraft("bitwarden:a:item-1")).toBeNull()
    expect(await loadNoteDraft("new")).toBeNull()
  })

  it("keeps a dropped draft dropped when the view changes at the same time", async () => {
    const draft = {
      name: "Abandoned",
      username: "alice",
      password: "pw",
      uris: [],
      notes: "",
      totp: "",
      customFields: [],
    }
    await saveEditDraft("bitwarden:a:item-1", draft)

    // Leaving the edit view drops its draft as the popup records the view it returns to.
    await Promise.all([
      saveEditDraft("bitwarden:a:item-1", null),
      saveNavigationState({ name: "main" }, "", newListPlace()),
    ])

    expect(await loadEditDraft("bitwarden:a:item-1")).toBeNull()
    expect((await loadViewCache())?.view).toEqual({ name: "main" })
  })
})
