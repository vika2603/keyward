import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { VaultError } from "@/lib/providers/types"
import {
  getSettings,
  MatchType,
  siteSettingsFor,
  updateSettings,
} from "@/lib/settings"
import { expectErrorCode } from "@/lib/test-support"
import { rememberFill } from "./filled-logins"
import { MAX_PASSWORD_LENGTH } from "./limits"
import { refreshLockedPrompts, unlockAndSavePrompt } from "./locked-save"
import { type PromptSession, promptSessions } from "./overlays"
import type { Providers } from "./providers"
import {
  forgetGenerated,
  recallGenerated,
  rememberGenerated,
} from "./recent-generated"
import { rememberUsername } from "./recent-usernames"
import {
  confirmPrompt,
  neverForSite,
  onSubmitted,
  promptFolders,
  promptState,
  type SubmittedLoginInput,
  showPrompt,
} from "./save-prompt"
import {
  accountVault,
  appleVault,
  type FakeVault,
  fakeProviders,
  liveProviders,
  pageModule,
  resetBackground,
  setFrame,
  siteEntry,
} from "./test-support"

vi.mock("./page", async () => (await import("./test-support")).pageModule)

const TAB = 7
const login = { username: "someone", password: "typed-password" }

const currentPrompt = () => promptSessions.get(TAB)
const emptyVault = () => fakeProviders(accountVault)
const bothVaults = () => fakeProviders(appleVault, accountVault)
function submit(providers: Providers, values: SubmittedLoginInput = login) {
  return onSubmitted(providers, TAB, 0, values)
}
function lockedAccount() {
  const lockedVault = { ...accountVault, status: "locked" as const }
  const vaults: { info: typeof accountVault }[] = [{ info: lockedVault }]
  const live = liveProviders(vaults)
  return { lockedVault, vaults, ...live }
}

/** The tab's pending prompt, as the prompt's requests claim it. */
async function pendingPrompt(): Promise<PromptSession> {
  const session = await currentPrompt()
  if (!session) throw new Error("No prompt is pending")
  return session
}

beforeEach(async () => {
  resetBackground()
  await forgetGenerated(TAB)
  setFrame(TAB, 0, "https://accounts.example.com/login")
})

const savedByApple: FakeVault = {
  info: appleVault,
  existing: { loginId: "apple-1", samePassword: undefined },
}

describe("onSubmitted", () => {
  it("keeps appended codes out of the prompt, but allows an actual password change", async () => {
    const { providers } = fakeProviders(savedByApple)
    setFrame(TAB, 0, "https://auth.redhat.com/login")
    await rememberFill(
      TAB,
      "redhat.com",
      appleVault.id,
      "apple-1",
      login.password,
    )
    const submitted = { ...login, password: `${login.password}123456` }
    await submit(providers, submitted)
    expect(await currentPrompt()).toBeNull()
    await submit(providers, { ...submitted, newPassword: true })
    expect(await currentPrompt()).toMatchObject({
      mode: "update",
      password: submitted.password,
    })
  })
  it("ignores the vault-confirmed code only for sign-in", async () => {
    const { providers } = fakeProviders({
      info: accountVault,
      existing: {
        loginId: "item-1",
        samePassword: false,
        appendedCode: true,
      },
    })
    setFrame(TAB, 0, "https://usaa.com/login")
    await submit(providers)
    expect(await currentPrompt()).toBeNull()
    await submit(providers, { ...login, newPassword: true })
    expect(await currentPrompt()).toMatchObject({ mode: "update" })
  })
  it("offers to save a login that no vault has", async () => {
    const { providers } = emptyVault()
    await submit(providers)
    const session = await currentPrompt()
    expect(session).toMatchObject({
      mode: "save",
      username: "someone",
      updates: [],
    })
    expect(session?.token).toBeTruthy()
    expect(pageModule.sendToFrame).toHaveBeenCalledWith(TAB, 0, {
      type: "prompt.show",
      token: expect.any(String),
    })
  })

  it("offers to update a login whose saved password differs", async () => {
    const { providers } = fakeProviders({
      info: accountVault,
      existing: { loginId: "item-1", samePassword: false },
    })
    await submit(providers)
    expect(await currentPrompt()).toMatchObject({
      mode: "update",
      updates: [{ vaultId: accountVault.id, loginId: "item-1" }],
    })
  })

  it("stays quiet when a vault already has the login, including Apple without its password", async () => {
    for (const existing of [
      { loginId: "item-1", samePassword: true },
      { loginId: "apple-1", samePassword: undefined },
    ]) {
      const { providers } = fakeProviders(accountVault, {
        info: appleVault,
        existing,
      })
      await submit(providers)
      expect(await currentPrompt()).toBeNull()
    }
  })

  it("neither updates nor saves again a login the vault keeps but Keyward may not change", async () => {
    const { providers } = fakeProviders({
      info: accountVault,
      existing: { loginId: "item-1", samePassword: false, editable: false },
    })
    await submit(providers)
    expect(await currentPrompt()).toBeNull()
  })

  it("does not treat several matching Apple services as a missing login", async () => {
    const { providers } = fakeProviders({
      info: appleVault,
      findExisting: () => {
        throw new VaultError(
          "Several matching logins",
          "apple.passwordMismatch",
        )
      },
    })
    await submit(providers)
    expect(await currentPrompt()).toBeNull()
    await submit(providers, { ...login, newPassword: true })
    expect(await currentPrompt()).toBeNull()
  })

  it.each([
    ["newly set", undefined, true],
    ["changed after fill", "old", true],
    ["unchanged after fill", login.password, false],
  ] as const)(
    "offers an Apple update only when the password changed (%s)",
    async (_, filled, update) => {
      const { providers } = fakeProviders(savedByApple)
      if (filled)
        await rememberFill(TAB, "example.com", appleVault.id, "apple-1", filled)
      await submit(providers, filled ? login : { ...login, newPassword: true })
      const prompt = await currentPrompt()
      if (!update) expect(prompt).toBeNull()
      else
        expect(prompt).toMatchObject({
          mode: "update",
          updates: [{ vaultId: appleVault.id, loginId: "apple-1" }],
        })
    },
  )

  it("names the site's only account when a change-password form does not", async () => {
    const saved = { id: "item-1", username: "someone", title: "Example" }
    const changed = {
      username: "",
      password: "typed-password",
      newPassword: true,
    }
    const { providers } = fakeProviders({
      info: accountVault,
      logins: [saved],
      existing: { loginId: "item-1", samePassword: false },
    })
    await submit(providers, changed)
    expect(await currentPrompt()).toMatchObject({
      mode: "update",
      username: "someone",
    })

    await promptSessions.remove(TAB)
    const two = fakeProviders({
      info: accountVault,
      logins: [saved, { ...saved, id: "item-2", username: "another" }],
    })
    await submit(two.providers, changed)
    expect(await currentPrompt()).toBeNull()
  })

  it("does not offer to save when no ready vault can store a login for the site", async () => {
    const { providers } = fakeProviders(
      { info: appleVault, canSave: false },
      { ...accountVault, status: "locked" },
    )
    await submit(providers)
    expect(await currentPrompt()).toBeNull()
    expect(pageModule.sendToFrame).not.toHaveBeenCalled()
  })

  it("offers a save while locked only for a vault that can store it, with a username or a new password", async () => {
    const locked = { ...accountVault, status: "locked" as const }
    const cannotSave = fakeProviders({ info: locked, canSave: false })
    await submit(cannotSave.providers)
    expect(await currentPrompt()).toBeNull()

    const { providers } = fakeProviders(locked)
    const passwordOnly = { username: "", password: login.password }
    await submit(providers, passwordOnly)
    expect(await currentPrompt()).toBeNull()

    await submit(providers, { ...passwordOnly, newPassword: true })
    expect(await pendingPrompt()).toMatchObject({ mode: "locked" })
  })

  it("ignores a submission longer than a login can be", async () => {
    const { providers } = emptyVault()
    await submit(providers, {
      ...login,
      currentPassword: "x".repeat(MAX_PASSWORD_LENGTH + 1),
    })
    expect(await currentPrompt()).toBeNull()

    await submit(providers)
    expect(await pendingPrompt()).toMatchObject({ mode: "save" })
  })

  it("offers only the vaults that can store a login for the site", async () => {
    const { providers } = fakeProviders(
      { info: appleVault, canSave: false },
      accountVault,
    )
    await submit(providers)
    const state = await promptState(providers, await pendingPrompt())
    expect(state.targets.map((t) => t.id)).toEqual([accountVault.id])
    expect(state.defaultTarget).toBe(accountVault.id)
  })

  it("leaves out a vault told never to save logins for the site, and stays quiet when none is left", async () => {
    const both = fakeProviders(
      { info: appleVault, refusesSaving: true },
      accountVault,
    )
    await submit(both.providers)
    const state = await promptState(both.providers, await pendingPrompt())
    expect(state.targets.map((target) => target.id)).toEqual([accountVault.id])

    await promptSessions.remove(TAB)
    const appleOnly = fakeProviders({ info: appleVault, refusesSaving: true })
    await submit(appleOnly.providers)
    expect(await currentPrompt()).toBeNull()
  })

  it("respects the settings and site rules that turn prompts off", async () => {
    const { providers } = emptyVault()
    await updateSettings({ askSave: false })
    await submit(providers)
    expect(await currentPrompt()).toBeNull()

    await updateSettings({
      askSave: true,
      sites: [siteEntry({ askSave: false })],
    })
    await submit(providers)
    expect(await currentPrompt()).toBeNull()
  })

  it("does not offer to save the same filled phone login again under its formatted number", async () => {
    const username = "+12025550123"
    const ref = { vaultId: appleVault.id, loginId: "phone" }
    const { providers } = fakeProviders({
      info: appleVault,
      findExisting: (_page, account) =>
        account === username
          ? { loginId: ref.loginId, samePassword: undefined }
          : null,
    })
    await rememberUsername(TAB, "example.com", username, ref)
    await rememberFill(
      TAB,
      "example.com",
      ref.vaultId,
      ref.loginId,
      "same-password",
    )
    await submit(providers, {
      username: "+1 202 555 0123",
      password: "same-password",
    })
    expect(await currentPrompt()).toBeNull()
    await submit(providers, {
      username: "+1 202 555 0124",
      password: "same-password",
    })
    expect(await currentPrompt()).toMatchObject({
      mode: "save",
      username: "+1 202 555 0124",
    })
  })

  it("joins the username of the first page of a two-step login with the password of the second", async () => {
    const { providers } = emptyVault()
    await submit(providers, { username: "someone", password: "" })
    expect(await currentPrompt()).toBeNull()
    setFrame(TAB, 0, "https://login.example.com/password")
    await submit(providers, {
      username: "",
      password: "typed-password",
    })
    expect(await currentPrompt()).toMatchObject({ username: "someone" })
  })

  it("takes the account the page names when the step before named none", async () => {
    const { providers } = emptyVault()
    const onPage = {
      username: "",
      password: "typed-password",
      usernameOnPage: "shown@example.com",
    }
    await submit(providers, onPage)
    expect(await currentPrompt()).toMatchObject({
      username: "shown@example.com",
    })
    // The username typed on the step before is surer than what the page shows.
    await promptSessions.remove(TAB)
    await submit(providers, { username: "someone", password: "" })
    await submit(providers, onPage)
    expect(await currentPrompt()).toMatchObject({ username: "someone" })
  })

  it("does not carry a remembered username to another site", async () => {
    const { providers } = emptyVault()
    await submit(providers, { username: "someone", password: "" })
    setFrame(TAB, 0, "https://other.org/login")
    await submit(providers, {
      username: "",
      password: "typed-password",
    })
    expect(await currentPrompt()).toBeNull()
  })
})

describe("neverForSite", () => {
  it("adds the host as a site of its own, which keeps what its parent site sets", async () => {
    const work = {
      id: "work",
      name: "Work",
      behavior: { vaults: ["bitwarden"], match: MatchType.Host },
    }
    const parent = siteEntry({ menuTrigger: "click" }, { rules: ["work"] })
    await updateSettings({ rules: [work], sites: [parent] })
    const { providers } = emptyVault()
    await submit(providers)
    await neverForSite(await pendingPrompt())
    const settings = await getSettings()
    expect(settings.sites).toEqual([
      parent,
      {
        site: "accounts.example.com",
        rules: [],
        behavior: { askSave: false, askUpdate: false },
      },
    ])
    expect(siteSettingsFor(settings, "accounts.example.com")).toMatchObject({
      askSave: false,
      askUpdate: false,
      menuTrigger: "click",
      vaults: ["bitwarden"],
      defaultMatch: MatchType.Host,
    })
    expect(await currentPrompt()).toBeNull()
  })

  it("changes the host's own site instead of adding one", async () => {
    const own = siteEntry(
      { vaults: ["apple"], menuTrigger: "focus" },
      { site: "accounts.example.com" },
    )
    await updateSettings({ sites: [own] })
    const { providers } = fakeProviders(appleVault)
    await submit(providers)
    await neverForSite(await pendingPrompt())
    expect((await getSettings()).sites).toEqual([
      {
        ...own,
        behavior: { ...own.behavior, askSave: false, askUpdate: false },
      },
    ])
  })
})

describe("confirmPrompt", () => {
  it("saves the login with the name and folder chosen in the prompt", async () => {
    const { providers, calls } = emptyVault()
    await submit(providers)
    await confirmPrompt(providers, await pendingPrompt(), accountVault.id, {
      name: "Accounts",
      folderId: "folder-1",
    })
    expect(calls.save).toHaveBeenCalledWith(
      accountVault.id,
      expect.objectContaining({
        username: "someone",
        password: "typed-password",
        details: expect.objectContaining({
          name: "Accounts",
          folderId: "folder-1",
        }),
      }),
      expect.any(String),
    )
  })

  it("saves a retried login only to the vaults that did not save it the first time", async () => {
    const { providers, calls } = bothVaults()
    let appleRefuses = true
    calls.save.mockImplementation((vaultId: string) => {
      if (vaultId === appleVault.id && appleRefuses)
        throw new Error("The Mac did not confirm")
    })
    const choices = {
      name: "",
      folderId: null,
      targetIds: [appleVault.id, accountVault.id],
    }
    await submit(providers)
    await expect(
      confirmPrompt(providers, await pendingPrompt(), null, choices),
    ).rejects.toThrow()
    expect(calls.save).toHaveBeenCalledWith(
      accountVault.id,
      expect.anything(),
      expect.any(String),
    )
    const state = await promptState(providers, await pendingPrompt())
    expect(state.targets.map((target) => target.id)).toEqual([appleVault.id])

    appleRefuses = false
    calls.save.mockClear()
    await confirmPrompt(providers, await pendingPrompt(), null, choices)
    expect(calls.save).toHaveBeenCalledOnce()
    expect(calls.save).toHaveBeenCalledWith(
      appleVault.id,
      expect.anything(),
      expect.any(String),
    )
    expect(await currentPrompt()).toBeNull()
  })

  it("names one save attempt for each prompt, the same on a retry after a failure", async () => {
    const { providers, calls } = emptyVault()
    calls.save.mockRejectedValueOnce(new VaultError("No answer", "network"))
    await submit(providers)
    await expect(
      confirmPrompt(providers, await pendingPrompt(), accountVault.id),
    ).rejects.toThrow()
    await confirmPrompt(providers, await pendingPrompt(), accountVault.id)
    await submit(providers, { ...login, username: "other" })
    await confirmPrompt(providers, await pendingPrompt(), accountVault.id)

    const [first, retry, next] = calls.save.mock.calls.map(
      ([, , attempt]) => attempt,
    )
    expect(first).toEqual(expect.any(String))
    expect(retry).toBe(first)
    expect(next).not.toBe(first)
  })

  it("lists folders only for a vault the prompt offers", async () => {
    const { providers } = emptyVault()
    await submit(providers)
    await expect(
      promptFolders(providers, await pendingPrompt(), "bitwarden:other"),
    ).resolves.toEqual([])
  })
})

describe("showPrompt", () => {
  it("shows a pending prompt again only on the site of the login, with a new token", async () => {
    const { providers } = emptyVault()
    await submit(providers)
    const first = (await currentPrompt())?.token
    pageModule.sendToFrame.mockClear()

    setFrame(TAB, 0, "https://unrelated.net/")
    await showPrompt(TAB)
    expect(pageModule.sendToFrame).not.toHaveBeenCalled()

    setFrame(TAB, 0, "https://www.example.com/home")
    await showPrompt(TAB)
    expect(pageModule.sendToFrame).toHaveBeenCalledTimes(1)
    expect((await currentPrompt())?.token).not.toBe(first)
  })
})

describe("a prompt that is saving", () => {
  const promptShown = expect.objectContaining({ type: "prompt.show" })

  /** A save that waits for the test; it ends with the test, so a failed test leaves none running. */
  function pendingSave() {
    const save = Promise.withResolvers<void>()
    onTestFinished(() => save.resolve())
    return save
  }

  async function loadDuringSave() {
    const { providers, calls } = emptyVault()
    const save = pendingSave()
    calls.save.mockImplementationOnce(() => save.promise)
    await submit(providers)
    const session = await pendingPrompt()
    const saving = confirmPrompt(providers, session, accountVault.id)
    await vi.waitFor(() => expect(calls.save).toHaveBeenCalledOnce())
    pageModule.sendToFrame.mockClear()
    await showPrompt(TAB)
    expect(pageModule.sendToFrame).not.toHaveBeenCalled()
    return { providers, calls, session, save, saving }
  }

  it("does not reopen or duplicate a successful save after a page load", async () => {
    const { providers, calls, session, save, saving } = await loadDuringSave()
    const second = confirmPrompt(providers, session, accountVault.id)
    save.resolve()
    await Promise.all([saving, second])
    expect(calls.save).toHaveBeenCalledOnce()
    expect(await currentPrompt()).toBeNull()
    expect(pageModule.sendToFrame).not.toHaveBeenCalledWith(TAB, 0, promptShown)
  })

  it.each([
    ["network", new VaultError("No reply", "network")],
    ["internal", new Error("No reply")],
  ] as const)(
    "reports the %s failure only once after a page load",
    async (code, error) => {
      const { providers, save, saving } = await loadDuringSave()
      save.reject(error)
      await expect(saving).rejects.toThrow()
      await vi.waitFor(() =>
        expect(pageModule.sendToFrame).toHaveBeenCalledWith(
          TAB,
          0,
          promptShown,
        ),
      )
      const session = await pendingPrompt()
      const first = await promptState(providers, session)
      expect(first.failure).toBe(code)
      expect((await promptState(providers, session)).failure).toBeUndefined()
    },
  )

  it("reports no failure to a later prompt after a successful save during a page load", async () => {
    const { providers, calls, save, saving } = await loadDuringSave()
    save.resolve()
    await saving

    // The next login in the tab fails to save in the prompt that shows it.
    calls.save.mockRejectedValueOnce(new VaultError("Refused", "network"))
    await submit(providers, { ...login, username: "other" })
    pageModule.sendToFrame.mockClear()
    await expect(
      confirmPrompt(providers, await pendingPrompt(), accountVault.id),
    ).rejects.toThrow()
    expect(pageModule.sendToFrame).not.toHaveBeenCalledWith(TAB, 0, promptShown)
    const state = await promptState(providers, await pendingPrompt())
    expect(state.failure).toBeUndefined()
  })

  it("stays locked while its unlock saves, and saves on a retry after the save fails", async () => {
    const { lockedVault, vaults, providers, calls } = lockedAccount()
    await submit(providers)
    const session = await pendingPrompt()
    const provider = providers.providerOf(lockedVault.id)
    provider.unlockVault = vi.fn(async () => {
      vaults[0] = { info: { ...lockedVault, status: "ready" } }
    })
    const save = pendingSave()
    calls.save.mockImplementationOnce(() => save.promise)
    pageModule.sendToFrame.mockClear()

    const saving = unlockAndSavePrompt(providers, session, {
      vaultId: lockedVault.id,
      masterPassword: "master-password",
    }).catch((error: unknown) => error)
    await vi.waitFor(() => expect(calls.save).toHaveBeenCalledOnce())
    await refreshLockedPrompts(providers)
    const duringSave = await pendingPrompt()
    expect(duringSave.mode).toBe("locked")
    const stateDuringSave = await promptState(providers, duringSave)
    expect(stateDuringSave.lockedVaults.map((vault) => vault.id)).toEqual([
      lockedVault.id,
    ])

    save.reject(new Error("The server did not answer"))
    expect(await saving).toBeInstanceOf(Error)
    await refreshLockedPrompts(providers)
    const kept = await pendingPrompt()
    expect(kept).toMatchObject({ mode: "save", token: session.token })
    expect(pageModule.sendToFrame).not.toHaveBeenCalledWith(TAB, 0, promptShown)

    await confirmPrompt(providers, kept, lockedVault.id)
    expect(calls.save).toHaveBeenCalledTimes(2)
    expect(await currentPrompt()).toBeNull()
  })

  it("never redirects a deferred save to another ready vault when the chosen one refuses", async () => {
    const chosen: FakeVault = {
      info: { ...appleVault, status: "locked" },
      refusesSaving: true,
    }
    const other: FakeVault = { info: { ...accountVault, status: "locked" } }
    const { providers, calls } = fakeProviders(chosen, other)
    await submit(providers)
    const prompt = await pendingPrompt()
    chosen.info = appleVault
    other.info = accountVault
    await expectErrorCode(
      unlockAndSavePrompt(providers, prompt, {
        vaultId: appleVault.id,
      }),
      "unknownVault",
    )
    expect(calls.save).not.toHaveBeenCalled()
    expect(calls.update).not.toHaveBeenCalled()
    expect((await pendingPrompt()).mode).toBe("save")
  })

  it("only updates the vault picked in the unlock prompt when two unlock together", async () => {
    const chosen: FakeVault = {
      info: { ...appleVault, status: "locked" },
      existing: { loginId: "apple-login", samePassword: undefined },
    }
    const other: FakeVault = {
      info: { ...accountVault, status: "locked" },
      existing: { loginId: "bw-login", samePassword: false },
    }
    const { providers, calls } = fakeProviders(chosen, other)
    await submit(providers, { ...login, newPassword: true })
    const prompt = await pendingPrompt()
    await promptSessions.set({
      ...prompt,
      pendingAutoSave: { vaultId: appleVault.id, name: "", folderId: null },
    })
    chosen.info = appleVault
    other.info = accountVault
    await refreshLockedPrompts(providers)
    expect(calls.update).toHaveBeenCalledOnce()
    expect(calls.update).toHaveBeenCalledWith(
      appleVault.id,
      "apple-login",
      expect.objectContaining({ password: login.password }),
    )
    expect(calls.save).not.toHaveBeenCalled()
  })

  it("saves a login the popup's unlock completes once, however often the vaults change meanwhile", async () => {
    const { lockedVault, vaults, providers, calls } = lockedAccount()
    await submit(providers)
    await promptSessions.set({
      ...(await pendingPrompt()),
      pendingAutoSave: { vaultId: lockedVault.id, name: "", folderId: null },
    })
    const save = pendingSave()
    calls.save.mockImplementationOnce(() => save.promise)
    vaults[0] = { info: { ...lockedVault, status: "ready" } }
    pageModule.sendToFrame.mockClear()

    const refreshed = refreshLockedPrompts(providers)
    await vi.waitFor(() => expect(calls.save).toHaveBeenCalledOnce())
    await refreshLockedPrompts(providers)
    expect(pageModule.sendToFrame).not.toHaveBeenCalledWith(TAB, 0, promptShown)

    save.resolve()
    await refreshed
    expect(calls.save).toHaveBeenCalledOnce()
    expect(await currentPrompt()).toBeNull()
  })
})

describe("Phase 2 save & update matrix, editable prompt, locked deferral and generated cache", () => {
  it("matches the right account on a multi-account change-password form using currentPassword", async () => {
    const { providers } = fakeProviders({
      info: accountVault,
      logins: [
        { id: "id-alice", username: "alice", title: "Example" },
        { id: "id-bob", username: "bob", title: "Example" },
      ],
      findExisting: (_page, username, password) => {
        if (username === "alice")
          return {
            loginId: "id-alice",
            samePassword: password === "alice-old",
          }
        if (username === "bob")
          return { loginId: "id-bob", samePassword: password === "bob-old" }
        return null
      },
    })
    // A previous login in the same tab must not override the current password on a different account.
    await rememberUsername(TAB, "example.com", "alice")
    await submit(providers, {
      username: "",
      password: "bob-new-password",
      currentPassword: "bob-old",
      newPassword: true,
    })
    expect(await currentPrompt()).toMatchObject({
      mode: "update",
      username: "bob",
      password: "bob-new-password",
      updates: [{ vaultId: accountVault.id, loginId: "id-bob" }],
    })
  })

  it("names the account by a current password only when one login Keyward may change has it", async () => {
    const changePassword = {
      username: "",
      password: "bob-new-password",
      currentPassword: "shared-old",
      newPassword: true,
    }
    const twoAccounts = [
      { id: "id-alice", username: "alice", title: "Example" },
      { id: "id-bob", username: "bob", title: "Example" },
    ]
    const shared = fakeProviders({
      info: accountVault,
      logins: twoAccounts,
      findExisting: (_page, username, password) => ({
        loginId: `id-${username}`,
        samePassword: password === "shared-old",
      }),
    })
    await submit(shared.providers, changePassword)
    expect(await currentPrompt()).toBeNull()

    const readOnly = fakeProviders({
      info: accountVault,
      logins: twoAccounts,
      findExisting: (_page, username, password) => ({
        loginId: `id-${username}`,
        samePassword: password === "shared-old",
        editable: username !== "bob",
      }),
    })
    await submit(readOnly.providers, changePassword)
    expect(await currentPrompt()).toMatchObject({
      mode: "update",
      username: "alice",
      updates: [{ vaultId: accountVault.id, loginId: "id-alice" }],
    })
  })

  it("stays quiet on a change-password form without username when current and new passwords match", async () => {
    const { providers } = fakeProviders({
      info: accountVault,
      logins: [{ id: "id-alice", username: "alice", title: "Example" }],
      existing: { loginId: "id-alice", samePassword: true },
    })
    await submit(providers, {
      username: "",
      password: "same-password",
      currentPassword: "same-password",
      newPassword: true,
    })
    expect(await currentPrompt()).toBeNull()
  })

  it("exposes password in promptState and saves user-edited username and password", async () => {
    const { providers, calls } = emptyVault()
    await submit(providers)
    const session = await pendingPrompt()
    const state = await promptState(providers, session)
    expect(state.password).toBe(login.password)

    await confirmPrompt(providers, session, accountVault.id, {
      name: "Work",
      folderId: null,
      username: "edited@example.com",
      password: "edited-password",
    })
    expect(calls.save).toHaveBeenCalledWith(
      accountVault.id,
      expect.objectContaining({
        username: "edited@example.com",
        password: "edited-password",
      }),
      expect.any(String),
    )
  })

  it("offers a locked prompt when all vaults are locked and auto-saves after inline Bitwarden unlock", async () => {
    const { lockedVault, vaults, providers, calls } = lockedAccount()
    await submit(providers)

    const session = await pendingPrompt()
    expect(session.mode).toBe("locked")
    const state = await promptState(providers, session)
    expect(state.lockedVaults).toEqual([lockedVault])

    const provider = providers.providerOf(lockedVault.id)
    provider.unlockVault = vi.fn(async () => {
      vaults[0] = { info: { ...lockedVault, status: "ready" } }
    })

    const result = await unlockAndSavePrompt(providers, session, {
      vaultId: lockedVault.id,
      masterPassword: "master-password",
      username: "alice-edited",
      password: "typed-password",
      name: "My Account",
    })
    expect(result).toEqual({ completed: true })
    expect(provider.unlockVault).toHaveBeenCalledWith(lockedVault.id, {
      masterPassword: "master-password",
    })
    expect(calls.save).toHaveBeenCalledWith(
      lockedVault.id,
      expect.objectContaining({
        username: "alice-edited",
        password: "typed-password",
      }),
      expect.any(String),
    )
    expect(await currentPrompt()).toBeNull()
  })

  it("transitions an externally unlocked locked prompt to save mode", async () => {
    const { vaults, providers } = lockedAccount()
    await submit(providers)
    expect((await pendingPrompt()).mode).toBe("locked")

    vaults[0] = { info: { ...accountVault, status: "ready" } }
    await refreshLockedPrompts(providers)
    expect((await pendingPrompt()).mode).toBe("save")
  })

  it("treats a submitted cached generated password as newPassword and recovers it on same-page submit", async () => {
    const page = new URL("https://accounts.example.com/login")
    await rememberGenerated(TAB, "example.com", page, "GenPass!234", true)

    const { providers } = fakeProviders(savedByApple)
    // Even without newPassword flag from the DOM, matching the cached generated password forces update.
    await submit(providers, {
      username: "someone",
      password: "GenPass!234",
      newPassword: false,
    })
    expect(await currentPrompt()).toMatchObject({
      mode: "update",
      password: "GenPass!234",
    })

    // Same-page submit where password field was cleared still recovers the filled generated password.
    await promptSessions.remove(TAB)
    await submit(providers, {
      username: "someone",
      password: "",
    })
    expect(await currentPrompt()).toMatchObject({
      mode: "update",
      password: "GenPass!234",
    })
  })

  it.each([true, false])(
    "clears a generated password only after a confirmed update (confirmed %s)",
    async (confirmed) => {
      const page = new URL("https://accounts.example.com/login")
      await rememberGenerated(TAB, "example.com", page, login.password, true)
      const { providers } = fakeProviders({
        info: appleVault,
        existing: { loginId: "sample", samePassword: undefined },
      })
      vi.spyOn(
        providers.providerOf(appleVault.id),
        "update",
      ).mockResolvedValueOnce({ loginId: "sample", confirmed })
      await submit(providers, { ...login, newPassword: true })
      await confirmPrompt(providers, await pendingPrompt(), appleVault.id)
      expect(await currentPrompt()).toBeNull()
      expect((await recallGenerated(TAB, "example.com"))?.password).toBe(
        confirmed ? undefined : login.password,
      )
    },
  )

  it("collects every matched vault on password change and updates Bitwarden before Apple", async () => {
    const order: string[] = []
    const { providers, calls } = fakeProviders(
      {
        info: appleVault,
        existing: { loginId: "apple-1", samePassword: undefined },
      },
      {
        info: accountVault,
        existing: { loginId: "bw-1", samePassword: false },
      },
    )
    calls.update.mockImplementation(async (vaultId: string) => {
      order.push(vaultId)
    })

    await submit(providers, {
      username: "someone",
      password: "brand-new-password",
      newPassword: true,
    })

    const session = await pendingPrompt()
    expect(session.mode).toBe("update")
    expect(session.updates).toEqual([
      { vaultId: appleVault.id, loginId: "apple-1" },
      { vaultId: accountVault.id, loginId: "bw-1" },
    ])

    const state = await promptState(providers, session)
    expect(state.updateVaults?.map((vault) => vault.id)).toEqual([
      appleVault.id,
      accountVault.id,
    ])

    await confirmPrompt(providers, session, null, {
      name: "",
      folderId: null,
      targetIds: [appleVault.id, accountVault.id],
    })
    expect(order).toEqual([accountVault.id, appleVault.id])
  })

  it("updates only the selected subset of matched vaults when targetIds is provided", async () => {
    const { providers, calls } = fakeProviders(
      {
        info: appleVault,
        existing: { loginId: "apple-1", samePassword: undefined },
      },
      {
        info: accountVault,
        existing: { loginId: "bw-1", samePassword: false },
      },
    )

    await submit(providers, {
      username: "someone",
      password: "brand-new-password",
      newPassword: true,
    })
    const session = await pendingPrompt()

    await confirmPrompt(providers, session, null, {
      name: "",
      folderId: null,
      targetIds: [accountVault.id],
    })
    expect(calls.update).toHaveBeenCalledTimes(1)
    expect(calls.update).toHaveBeenCalledWith(
      accountVault.id,
      "bw-1",
      expect.objectContaining({ password: "brand-new-password" }),
    )
  })

  it("saves into multiple selected vaults in save mode with Bitwarden before Apple", async () => {
    const order: string[] = []
    const { providers, calls } = bothVaults()
    calls.save.mockImplementation(async (vaultId: string) => {
      order.push(vaultId)
    })

    await submit(providers)
    const session = await pendingPrompt()
    expect(session.mode).toBe("save")

    await confirmPrompt(providers, session, appleVault.id, {
      name: "Example",
      folderId: "f-1",
      targetIds: [appleVault.id, accountVault.id],
    })
    expect(order).toEqual([accountVault.id, appleVault.id])
    expect(calls.save).toHaveBeenCalledWith(
      accountVault.id,
      expect.objectContaining({
        details: expect.objectContaining({ name: "Example", folderId: "f-1" }),
      }),
      expect.any(String),
    )
  })

  it("tells the prompt which of its vaults keep a login's name and folder", async () => {
    const { providers } = bothVaults()
    await submit(providers)
    const state = await promptState(providers, await pendingPrompt())
    expect(state.targets.map((vault) => vault.id)).toEqual([
      appleVault.id,
      accountVault.id,
    ])
    expect(state.detailTargetIds).toEqual([accountVault.id])
  })
})
