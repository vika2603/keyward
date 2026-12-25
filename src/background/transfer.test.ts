import { describe, expect, it, vi } from "vitest"
import type {
  Credential,
  EditableLogin,
  EditableNote,
  ExistingLogin,
  LoginDetails,
  NewLogin,
  NoteDetails,
  VaultInfo,
  VaultProvider,
} from "@/lib/providers/types"
import { Providers } from "./providers"
import { traitsOf } from "./test-support"
import {
  transferLogin,
  transferNote,
  transferNoteTargets,
  transferTargets,
} from "./transfer"

interface MockVaultConfig {
  info: VaultInfo
  details?: LoginDetails
  editableLogin?: EditableLogin
  credential?: Credential
  noteDetails?: NoteDetails
  editableNote?: EditableNote
  existing?: ExistingLogin | null
  canSave?: (url: URL) => boolean
  supportsRemove?: boolean
  supportsNotes?: boolean
  supportsAppleCodeSetup?: boolean
}

function makeProviders(configs: MockVaultConfig[]) {
  const calls = {
    save: vi.fn<
      (vaultId: string, login: NewLogin, attempt?: string) => Promise<void>
    >(async () => {}),
    update: vi.fn<
      (vaultId: string, loginId: string, login: NewLogin) => Promise<string>
    >(async (_vaultId, loginId) => loginId),
    remove: vi.fn<(vaultId: string, itemId: string) => Promise<void>>(
      async () => {},
    ),
    saveNote: vi.fn<
      (vaultId: string, note: EditableNote, attempt?: string) => Promise<void>
    >(async () => {}),
    setUpCode: vi.fn<
      (
        vaultId: string,
        loginId: string | null,
        page: URL,
        uri: string,
      ) => Promise<void>
    >(async () => {}),
  }

  const byId = new Map(configs.map((config) => [config.info.id, config]))
  const list: VaultProvider[] = configs.map((config) => {
    const base: VaultProvider = {
      kind: config.info.kind,
      traits: traitsOf(config.info.kind),
      ownsVault: (vaultId) => vaultId === config.info.id,
      vaults: async () => [config.info],
      logins: async () => [],
      search: async () => ({ logins: [] }),
      credential: async () =>
        config.credential ?? { username: "alice", password: "secret" },
      details: async () =>
        config.details ?? {
          username: "alice",
          name: "GitHub",
          uris: ["https://github.com"],
          hasCode: false,
          secretsWithheld: false,
          editable: config.info.kind === "bitwarden",
        },
      codeLogins: async () => [],
      oneTimeCode: async () => ({ code: "123456" }),
      canSave: (url) =>
        config.canSave
          ? config.canSave(url)
          : config.info.kind === "bitwarden" ||
            !url.hostname.endsWith(".local"),
      save: calls.save,
      update: calls.update,
      findExisting: async () => config.existing ?? null,
      lock: async () => {},
      lockAll: async () => {},
    }
    if (config.editableLogin) {
      base.editable = async () => config.editableLogin as EditableLogin
    }
    if (config.info.kind === "bitwarden") base.folders = async () => []
    if (config.supportsRemove ?? config.info.kind === "bitwarden") {
      base.remove = calls.remove
    }
    if (config.supportsNotes ?? config.info.kind === "bitwarden") {
      base.note = async () =>
        config.noteDetails ?? {
          name: "Recovery codes",
          text: "1111-2222",
          customFields: [],
          withheld: false,
          editable: true,
        }
      base.editableNote = async () =>
        config.editableNote ?? {
          name: "Recovery codes",
          text: "1111-2222",
          customFields: [],
          folderId: null,
          reprompt: false,
        }
      base.saveNote = calls.saveNote
    }
    if (config.supportsAppleCodeSetup) {
      base.codeSetup = () => "app"
      base.setUpCode = calls.setUpCode
    }
    return base
  })

  return { providers: new Providers(list), calls, byId }
}

const appleInfo: VaultInfo = {
  id: "apple",
  kind: "apple",
  label: "Passwords",
  status: "ready",
}

const personalBw: VaultInfo = {
  id: "bitwarden:personal",
  kind: "bitwarden",
  label: "personal@example.com",
  status: "ready",
}

const workBw: VaultInfo = {
  id: "bitwarden:work",
  kind: "bitwarden",
  label: "work@example.com",
  status: "ready",
}

it("warns about attachments and blocks moves even when the popup requests one", async () => {
  const { providers, calls } = makeProviders([
    {
      info: personalBw,
      details: {
        username: "alice",
        uris: ["https://example.com"],
        editable: true,
        hasCode: false,
        secretsWithheld: false,
        attachments: ["invoice.pdf"],
      },
      noteDetails: {
        name: "Notes",
        text: "example",
        editable: true,
        withheld: false,
        attachments: [""],
      },
    },
    { info: workBw },
  ])
  const sourceVaultId = personalBw.id
  const args = {
    sourceVaultId,
    targetVaultId: workBw.id,
    move: true,
    folderId: null,
  }
  expect(
    (await transferTargets(providers, sourceVaultId, "login")).targets[0],
  ).toMatchObject({ canMove: false, omittedFields: ["attachments"] })
  expect(
    (await transferNoteTargets(providers, sourceVaultId, "note")).targets[0],
  ).toMatchObject({ canMove: false, omitsAttachments: true })
  await expect(
    transferLogin(providers, { ...args, loginId: "login", conflict: "create" }),
  ).rejects.toMatchObject({ code: "notEditable" })
  await expect(
    transferNote(providers, { ...args, noteId: "note" }),
  ).rejects.toMatchObject({ code: "notEditable" })
  expect(calls.save).not.toHaveBeenCalled()
  expect(calls.saveNote).not.toHaveBeenCalled()
  expect(calls.remove).not.toHaveBeenCalled()
})

describe("transferTargets", () => {
  it("reports omitted fields and blocks moving when overwriting an existing Apple entry", async () => {
    const { providers } = makeProviders([
      {
        info: personalBw,
        details: {
          username: "alice",
          name: "GitHub",
          uris: ["https://github.com", "https://gist.github.com"],
          notes: "recovery note",
          customFields: [{ kind: "text", name: "pin", value: "42" }],
          hasCode: true,
          hasPasskey: true,
          secretsWithheld: false,
          editable: true,
        },
        editableLogin: {
          name: "GitHub",
          username: "alice",
          password: "pw",
          uris: [
            { uri: "https://github.com", match: null },
            { uri: "https://gist.github.com", match: null },
          ],
          notes: "recovery note",
          totp: "JBSWY3DPEHPK3PXP",
          customFields: [{ kind: "text", name: "pin", value: "42" }],
        },
      },
      {
        info: appleInfo,
        existing: { loginId: "apple-1", samePassword: undefined },
      },
      {
        info: workBw,
        existing: null,
      },
    ])

    const result = await transferTargets(providers, personalBw.id, "login-1")
    expect(result.sourceEditable).toBe(true)

    const appleTarget = result.targets.find((t) => t.vault.id === appleInfo.id)
    expect(appleTarget).toMatchObject({
      existing: { loginId: "apple-1", editable: true },
      canMove: false,
      omittedFields: ["notes", "customFields", "extraUris", "totp", "passkeys"],
    })

    const workTarget = result.targets.find((t) => t.vault.id === workBw.id)
    expect(workTarget).toMatchObject({
      existing: null,
      canMove: true,
      omittedFields: ["passkeys"],
    })
  })

  it("allows moving Bitwarden to Apple when Apple does not have an existing entry yet", async () => {
    const { providers } = makeProviders([
      { info: personalBw },
      { info: appleInfo, existing: null },
    ])

    const result = await transferTargets(providers, personalBw.id, "login-1")
    expect(result.targets[0]).toMatchObject({
      vault: appleInfo,
      existing: null,
      canMove: true,
    })
  })

  it("marks Apple source as non-movable and flags TOTP seed as omitted", async () => {
    const { providers } = makeProviders([
      {
        info: appleInfo,
        details: {
          username: "alice",
          name: "GitHub",
          uris: ["github.com"],
          hasCode: true,
          secretsWithheld: false,
          editable: false,
        },
      },
      { info: personalBw, existing: null },
    ])

    const result = await transferTargets(providers, appleInfo.id, "apple-1")
    expect(result.sourceEditable).toBe(false)
    expect(result.targets[0]).toMatchObject({
      vault: personalBw,
      canMove: false,
      omittedFields: ["totp"],
    })
  })

  it("says per target what happens to its existing login and whether it files the copy in a folder", async () => {
    const readOnlyBw: VaultInfo = { ...workBw, id: "bitwarden:shared" }
    const { providers } = makeProviders([
      { info: personalBw },
      {
        info: appleInfo,
        existing: { loginId: "apple-1", samePassword: undefined },
      },
      { info: workBw, existing: { loginId: "bw-1", samePassword: false } },
      {
        info: readOnlyBw,
        existing: { loginId: "bw-2", samePassword: false, editable: false },
      },
    ])

    const { targets } = await transferTargets(
      providers,
      personalBw.id,
      "login-1",
    )
    const byId = new Map(targets.map((target) => [target.vault.id, target]))
    expect(byId.get(appleInfo.id)).toMatchObject({
      onExisting: "replace",
      keepsFolders: false,
    })
    expect(byId.get(workBw.id)).toMatchObject({
      onExisting: "choose",
      keepsFolders: true,
    })
    expect(byId.get(readOnlyBw.id)).toMatchObject({
      onExisting: "copy",
      keepsFolders: true,
    })
  })

  it("flags the authenticator key as omitted when the source login is read-only", async () => {
    const { providers } = makeProviders([
      {
        info: personalBw,
        details: {
          username: "alice",
          name: "GitHub",
          uris: ["https://github.com"],
          hasCode: true,
          secretsWithheld: false,
          editable: false,
        },
        editableLogin: {
          name: "GitHub",
          username: "alice",
          password: "pw",
          uris: [{ uri: "https://github.com", match: null }],
          notes: "",
          totp: "JBSWY3DPEHPK3PXP",
          customFields: [],
        },
      },
      { info: workBw, existing: null },
    ])

    const result = await transferTargets(providers, personalBw.id, "login-1")
    expect(result.targets[0]?.omittedFields).toEqual(["totp"])
  })
})

describe("transferLogin", () => {
  it("moves a Bitwarden login to another Bitwarden vault preserving full details and trashing source", async () => {
    const editableLogin: EditableLogin = {
      name: "GitHub",
      username: "alice",
      password: "super-secret-password",
      uris: [
        { uri: "https://github.com", match: 1 },
        { uri: "https://gist.github.com", match: null },
      ],
      notes: "backup note",
      totp: "JBSWY3DPEHPK3PXP",
      customFields: [{ kind: "text", name: "org", value: "acme" }],
      folderId: "old-folder",
      reprompt: true,
    }
    const { providers, calls } = makeProviders([
      { info: personalBw, editableLogin },
      { info: workBw, existing: null },
    ])

    const result = await transferLogin(providers, {
      sourceVaultId: personalBw.id,
      loginId: "login-1",
      targetVaultId: workBw.id,
      conflict: "create",
      move: true,
      folderId: "work-folder",
      attempt: "transfer-1",
    })

    expect(result).toEqual({ outcome: "created", moved: true })
    expect(calls.save).toHaveBeenCalledWith(
      workBw.id,
      expect.objectContaining({
        username: "alice",
        password: "super-secret-password",
        details: expect.objectContaining({
          name: "GitHub",
          notes: "backup note",
          totp: "JBSWY3DPEHPK3PXP",
          folderId: "work-folder",
          reprompt: true,
          uris: editableLogin.uris,
          customFields: editableLogin.customFields,
        }),
      }),
      "transfer-1",
    )
    expect(calls.remove).toHaveBeenCalledWith(personalBw.id, "login-1")
  })

  it("reports a login the target took but whose original stays when trashing the original fails", async () => {
    const { providers, calls } = makeProviders([
      { info: personalBw },
      { info: workBw, existing: null },
    ])
    calls.remove.mockRejectedValueOnce(new Error("Internal error injected"))

    const result = await transferLogin(providers, {
      sourceVaultId: personalBw.id,
      loginId: "login-1",
      targetVaultId: workBw.id,
      conflict: "create",
      move: true,
      folderId: null,
    })

    expect(result).toEqual({
      outcome: "created",
      moved: false,
      originalKept: true,
    })
    expect(calls.save).toHaveBeenCalledOnce()
  })

  it("updates an existing Bitwarden login when conflict is update", async () => {
    const { providers, calls } = makeProviders([
      {
        info: appleInfo,
        details: {
          username: "alice",
          name: "GitHub",
          uris: ["github.com"],
          hasCode: false,
          secretsWithheld: false,
          editable: false,
        },
        credential: { username: "alice", password: "apple-password" },
      },
      {
        info: personalBw,
        existing: { loginId: "bw-existing", samePassword: false },
      },
    ])

    const result = await transferLogin(providers, {
      sourceVaultId: appleInfo.id,
      loginId: "apple-1",
      targetVaultId: personalBw.id,
      conflict: "update",
      move: false,
      folderId: null,
    })

    expect(result).toEqual({ outcome: "updated", moved: false })
    expect(calls.update).toHaveBeenCalledWith(
      personalBw.id,
      "bw-existing",
      expect.objectContaining({
        username: "alice",
        password: "apple-password",
      }),
    )
    expect(calls.remove).not.toHaveBeenCalled()
  })

  it("keeps the original and skips the write when the target lookup fails during a move", async () => {
    const { providers, calls } = makeProviders([
      {
        info: personalBw,
        editableLogin: {
          name: "GitHub",
          username: "alice",
          password: "pw",
          uris: [{ uri: "https://github.com", match: null }],
          notes: "",
          totp: "",
          customFields: [],
        },
      },
      { info: appleInfo },
      { info: workBw },
    ])
    vi.spyOn(
      providers.providerOf(appleInfo.id),
      "findExisting",
    ).mockRejectedValue(new Error("Target unavailable"))
    const { targets } = await transferTargets(
      providers,
      personalBw.id,
      "login-1",
    )
    expect(targets.map(({ vault }) => vault.id)).toEqual([workBw.id])
    await expect(
      transferLogin(providers, {
        sourceVaultId: personalBw.id,
        loginId: "login-1",
        targetVaultId: appleInfo.id,
        conflict: "create",
        move: true,
        folderId: null,
      }),
    ).rejects.toThrow("Target unavailable")
    expect(calls.save).not.toHaveBeenCalled()
    expect(calls.update).not.toHaveBeenCalled()
    expect(calls.remove).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    "refuses to move when overwriting an existing Passwords login (code setup: %s)",
    async (importTotp) => {
      const { providers, calls } = makeProviders([
        {
          info: personalBw,
          editableLogin: {
            name: "GitHub",
            username: "alice",
            password: "pw",
            uris: [{ uri: "https://github.com", match: null }],
            notes: "",
            totp: "",
            customFields: [],
          },
        },
        {
          info: appleInfo,
          existing: { loginId: "apple-1", samePassword: undefined },
        },
      ])

      await expect(
        transferLogin(providers, {
          sourceVaultId: personalBw.id,
          loginId: "login-1",
          targetVaultId: appleInfo.id,
          conflict: importTotp ? "create" : "update",
          move: true,
          folderId: null,
          importTotp,
        }),
      ).rejects.toThrow(/Cannot move/)
      expect(calls.update).not.toHaveBeenCalled()
      expect(calls.remove).not.toHaveBeenCalled()
    },
  )

  it("keeps the Bitwarden original when sending the code to Passwords, even if asked to move it", async () => {
    const { providers, calls } = makeProviders([
      {
        info: personalBw,
        details: {
          username: "alice",
          name: "GitHub",
          uris: ["https://github.com"],
          hasCode: true,
          secretsWithheld: false,
          editable: true,
        },
        editableLogin: {
          name: "GitHub",
          username: "alice",
          password: "pw",
          uris: [{ uri: "https://github.com", match: null }],
          notes: "",
          totp: "JBSWY3DPEHPK3PXP",
          customFields: [],
        },
      },
      { info: appleInfo, existing: null, supportsAppleCodeSetup: true },
    ])

    const targets = await transferTargets(providers, personalBw.id, "login-1")
    expect(targets.targets[0]?.canImportTotp).toBe(true)

    const result = await transferLogin(providers, {
      sourceVaultId: personalBw.id,
      loginId: "login-1",
      targetVaultId: appleInfo.id,
      conflict: "create",
      move: true,
      folderId: null,
      importTotp: true,
    })

    expect(calls.remove).not.toHaveBeenCalled()
    expect(result).toEqual({
      outcome: "created",
      moved: false,
      totpSetupRequested: true,
    })
    expect(calls.setUpCode).toHaveBeenCalledWith(
      appleInfo.id,
      null,
      expect.any(URL),
      expect.stringMatching(/^otpauth:\/\/totp\/.*secret=JBSWY3DPEHPK3PXP/i),
    )
  })
})

describe("reading a login Keyward may not edit", () => {
  it("gives a bare host as its https origin, keeps a full address as saved, and leaves a missing name empty", async () => {
    const { providers, calls } = makeProviders([
      {
        info: personalBw,
        details: {
          username: "alice",
          uris: ["https://github.com/login", "gist.github.com"],
          hasCode: false,
          secretsWithheld: false,
          editable: false,
        },
      },
      { info: workBw, existing: null },
    ])

    await transferLogin(providers, {
      sourceVaultId: personalBw.id,
      loginId: "login-1",
      targetVaultId: workBw.id,
      conflict: "create",
      move: false,
      folderId: null,
    })

    expect(calls.save).toHaveBeenCalledWith(
      workBw.id,
      expect.objectContaining({
        details: expect.objectContaining({
          name: "",
          uris: [
            { uri: "https://github.com/login", match: null },
            { uri: "https://gist.github.com", match: null },
          ],
        }),
      }),
      undefined,
    )
  })
})

describe("note transfer", () => {
  it("lists only other note-capable vaults and moves a secure note between Bitwarden vaults", async () => {
    const { providers, calls } = makeProviders([
      {
        info: personalBw,
        editableNote: {
          name: "SSH key",
          text: "private-text",
          customFields: [{ kind: "text", name: "host", value: "bastion" }],
          reprompt: true,
        },
      },
      { info: workBw },
      { info: appleInfo },
    ])

    const targets = await transferNoteTargets(providers, personalBw.id, "n-1")
    expect(targets.targets).toEqual([
      { vault: expect.objectContaining(workBw), canMove: true },
    ])

    const result = await transferNote(providers, {
      sourceVaultId: personalBw.id,
      noteId: "n-1",
      targetVaultId: workBw.id,
      move: true,
      folderId: "work-notes",
      attempt: "transfer-1",
    })
    expect(result).toEqual({ moved: true })
    expect(calls.saveNote).toHaveBeenCalledWith(
      workBw.id,
      {
        name: "SSH key",
        text: "private-text",
        customFields: [{ kind: "text", name: "host", value: "bastion" }],
        folderId: "work-notes",
        reprompt: true,
      },
      "transfer-1",
    )
    expect(calls.remove).toHaveBeenCalledWith(personalBw.id, "n-1")
  })

  it("reports a note the target took but whose original stays when trashing the original fails", async () => {
    const { providers, calls } = makeProviders([
      {
        info: personalBw,
        editableNote: {
          name: "SSH key",
          text: "private-text",
          customFields: [],
          reprompt: false,
        },
      },
      { info: workBw },
    ])
    calls.remove.mockRejectedValueOnce(new Error("Internal error injected"))

    const result = await transferNote(providers, {
      sourceVaultId: personalBw.id,
      noteId: "n-1",
      targetVaultId: workBw.id,
      move: true,
      folderId: null,
    })

    expect(result).toEqual({ moved: false, originalKept: true })
    expect(calls.saveNote).toHaveBeenCalledOnce()
  })
})
