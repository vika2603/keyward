import { describe, expect, it, vi } from "vitest"
import type { StoredPasskey } from "@/lib/passkeys/types"
import { BITWARDEN_TRAITS } from "@/lib/providers/bitwarden/bitwarden-provider"
import type {
  EditableLogin,
  EditableNote,
  ExistingLogin,
  Folder,
  LoginDetails,
  LoginSummary,
  NewLogin,
  NoteDetails,
  NoteSummary,
  VaultInfo,
  VaultProvider,
} from "@/lib/providers/types"
import { decryptVaultBackup } from "@/lib/vault-backup"
import { batchTransferVault } from "./batch-transfer"
import { Providers } from "./providers"
import { transferLogin, transferTargets } from "./transfer"
import { exportEncryptedVaultBackup } from "./vault-backup-export"

const SAMPLE_PASSKEY: StoredPasskey = {
  credentialId: "cred-abc",
  keyType: "public-key",
  keyAlgorithm: "ECDSA",
  keyCurve: "P-256",
  keyValue: "private-key-pkcs8",
  rpId: "github.com",
  rpName: "GitHub",
  userHandle: "handle-1",
  userName: "alice",
  userDisplayName: "Alice",
  counter: "0",
  discoverable: "true",
  creationDate: "2026-11-30T08:00:00.000Z",
}

const sourceInfo: VaultInfo = {
  id: "bitwarden:src",
  kind: "bitwarden",
  label: "Source Vault",
  status: "ready",
}

const targetInfo: VaultInfo = {
  id: "bitwarden:dst",
  kind: "bitwarden",
  label: "Target Vault",
  status: "ready",
}

interface ItemFixture {
  summary: LoginSummary
  details: LoginDetails
  editable: EditableLogin
  passkeys?: StoredPasskey[]
}

interface NoteFixture {
  summary: NoteSummary
  details: NoteDetails
  editable: EditableNote
}

function makeBitwardenVault(options: {
  info: VaultInfo
  folders?: Folder[]
  logins?: ItemFixture[]
  notes?: NoteFixture[]
  existingByUrl?: Map<string, ExistingLogin>
}) {
  const createdFolders: Folder[] = [...(options.folders ?? [])]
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
    createFolder: vi.fn<(vaultId: string, name: string) => Promise<Folder>>(
      async (_vaultId, name) => {
        const folder = { id: `dst-folder-${createdFolders.length + 1}`, name }
        createdFolders.push(folder)
        return folder
      },
    ),
  }

  const loginMap = new Map(
    (options.logins ?? []).map((item) => [item.summary.id, item]),
  )
  const noteMap = new Map(
    (options.notes ?? []).map((item) => [item.summary.id, item]),
  )

  const provider: VaultProvider = {
    kind: "bitwarden",
    traits: BITWARDEN_TRAITS,
    ownsVault: (vaultId) => vaultId === options.info.id,
    vaults: async () => [options.info],
    logins: async () => [],
    search: async () => ({ logins: [] }),
    allItems: async () => ({
      logins: (options.logins ?? []).map((item) => item.summary),
      notes: (options.notes ?? []).map((item) => item.summary),
      groups: {
        organizations: [],
        folders: createdFolders,
        collections: [],
      },
    }),
    folders: async () => createdFolders,
    createFolder: calls.createFolder,
    credential: async (_vaultId, loginId) => {
      const item = loginMap.get(loginId)
      return {
        username: item?.editable.username ?? "",
        password: item?.editable.password ?? "",
      }
    },
    details: async (_vaultId, loginId) => {
      const item = loginMap.get(loginId)
      if (!item) throw new Error(`Missing login ${loginId}`)
      return item.details
    },
    editable: async (_vaultId, loginId) => {
      const item = loginMap.get(loginId)
      if (!item) throw new Error(`Missing login ${loginId}`)
      return item.editable
    },
    passkeys: async (_vaultId, loginId) =>
      loginMap.get(loginId)?.passkeys ?? [],
    note: async (_vaultId, noteId) => {
      const note = noteMap.get(noteId)
      if (!note) throw new Error(`Missing note ${noteId}`)
      return note.details
    },
    editableNote: async (_vaultId, noteId) => {
      const note = noteMap.get(noteId)
      if (!note) throw new Error(`Missing note ${noteId}`)
      return note.editable
    },
    codeLogins: async () => [],
    oneTimeCode: async () => ({ code: "123456" }),
    canSave: () => true,
    save: calls.save,
    update: calls.update,
    remove: calls.remove,
    saveNote: calls.saveNote,
    findExisting: async (_vaultId, page, username) =>
      options.existingByUrl?.get(`${page.hostname}:${username}`) ?? null,
    lock: async () => {},
    lockAll: async () => {},
  }

  return { provider, calls }
}

describe("batchTransferVault", () => {
  it("migrates a folder and its subfolders with passkeys and notes, recreating folders by name", async () => {
    const src = makeBitwardenVault({
      info: sourceInfo,
      folders: [
        { id: "f-work", name: "Work" },
        { id: "f-sub", name: "Work/Prod" },
        { id: "f-other", name: "Personal" },
      ],
      logins: [
        {
          summary: {
            id: "l-1",
            title: "GitHub",
            username: "alice",
            host: "github.com",
            grouping: {
              organizationId: null,
              folderId: "f-work",
              collectionIds: [],
            },
          },
          details: {
            username: "alice",
            name: "GitHub",
            uris: ["https://github.com"],
            hasCode: true,
            hasPasskey: true,
            secretsWithheld: false,
            editable: true,
          },
          editable: {
            name: "GitHub",
            username: "alice",
            password: "pw-1",
            uris: [{ uri: "https://github.com", match: null }],
            notes: "work account",
            totp: "JBSWY3DPEHPK3PXP",
            customFields: [],
            folderId: "f-work",
          },
          passkeys: [SAMPLE_PASSKEY],
        },
        {
          summary: {
            id: "l-2",
            title: "Prod Console",
            username: "ops",
            host: "prod.example.com",
            grouping: {
              organizationId: null,
              folderId: "f-sub",
              collectionIds: [],
            },
          },
          details: {
            username: "ops",
            name: "Prod Console",
            uris: ["https://prod.example.com"],
            hasCode: false,
            secretsWithheld: false,
            editable: true,
          },
          editable: {
            name: "Prod Console",
            username: "ops",
            password: "pw-2",
            uris: [{ uri: "https://prod.example.com", match: null }],
            notes: "",
            totp: "",
            customFields: [],
            folderId: "f-sub",
          },
        },
        {
          summary: {
            id: "l-3",
            title: "Personal Mail",
            username: "me",
            host: "mail.example.org",
            grouping: {
              organizationId: null,
              folderId: "f-other",
              collectionIds: [],
            },
          },
          details: {
            username: "me",
            name: "Personal Mail",
            uris: ["https://mail.example.org"],
            hasCode: false,
            secretsWithheld: false,
            editable: true,
          },
          editable: {
            name: "Personal Mail",
            username: "me",
            password: "pw-3",
            uris: [{ uri: "https://mail.example.org", match: null }],
            notes: "",
            totp: "",
            customFields: [],
            folderId: "f-other",
          },
        },
      ],
      notes: [
        {
          summary: {
            id: "n-1",
            name: "SSH Config",
            grouping: {
              organizationId: null,
              folderId: "f-sub",
              collectionIds: [],
            },
          },
          details: {
            name: "SSH Config",
            text: "Host prod",
            customFields: [],
            withheld: false,
            editable: true,
          },
          editable: {
            name: "SSH Config",
            text: "Host prod",
            customFields: [],
            folderId: "f-sub",
          },
        },
      ],
    })
    const dst = makeBitwardenVault({
      info: targetInfo,
      folders: [{ id: "dst-work", name: "Work" }],
    })
    const providers = new Providers([src.provider, dst.provider])

    const result = await batchTransferVault(providers, {
      sourceVaultId: sourceInfo.id,
      targetVaultId: targetInfo.id,
      folderId: "f-work",
      includeSubfolders: true,
      conflict: "create",
      move: true,
    })

    expect(result).toEqual({
      created: 3,
      updated: 0,
      skipped: 0,
      moved: 3,
      kept: 0,
      failed: 0,
    })
    expect(dst.calls.createFolder).toHaveBeenCalledTimes(1)
    expect(dst.calls.createFolder).toHaveBeenCalledWith(
      targetInfo.id,
      "Work/Prod",
    )
    expect(dst.calls.save).toHaveBeenCalledWith(
      targetInfo.id,
      expect.objectContaining({
        username: "alice",
        details: expect.objectContaining({
          folderId: "dst-work",
          fido2Credentials: [SAMPLE_PASSKEY],
        }),
      }),
      expect.any(String),
    )
    expect(dst.calls.saveNote).toHaveBeenCalledTimes(1)
    expect(src.calls.remove).toHaveBeenCalledTimes(3)
    // Each item is its own attempt to be stored, so a lost reply is looked for in the run.
    const attempts = [
      ...dst.calls.save.mock.calls.map(([, , attempt]) => attempt),
      ...dst.calls.saveNote.mock.calls.map(([, , attempt]) => attempt),
    ]
    expect(attempts.every((attempt) => typeof attempt === "string")).toBe(true)
    expect(new Set(attempts).size).toBe(3)
  })

  it("does not trash source items when conflict is update and only password was updated", async () => {
    const src = makeBitwardenVault({
      info: sourceInfo,
      logins: [
        {
          summary: {
            id: "l-1",
            title: "GitHub",
            username: "alice",
            host: "github.com",
          },
          details: {
            username: "alice",
            name: "GitHub",
            uris: ["https://github.com"],
            hasCode: true,
            hasPasskey: true,
            secretsWithheld: false,
            editable: true,
          },
          editable: {
            name: "GitHub",
            username: "alice",
            password: "new-password",
            uris: [{ uri: "https://github.com", match: null }],
            notes: "keep me safe",
            totp: "JBSWY3DPEHPK3PXP",
            customFields: [],
          },
          passkeys: [SAMPLE_PASSKEY],
        },
      ],
    })
    const dst = makeBitwardenVault({
      info: targetInfo,
      existingByUrl: new Map([
        ["github.com:alice", { loginId: "dst-1", samePassword: false }],
      ]),
    })
    const providers = new Providers([src.provider, dst.provider])

    const result = await batchTransferVault(providers, {
      sourceVaultId: sourceInfo.id,
      targetVaultId: targetInfo.id,
      folderId: "all",
      includeSubfolders: true,
      conflict: "update",
      move: true,
    })

    expect(result).toEqual({
      created: 0,
      updated: 1,
      skipped: 0,
      moved: 0,
      kept: 0,
      failed: 0,
    })
    expect(dst.calls.update).toHaveBeenCalledWith(
      targetInfo.id,
      "dst-1",
      expect.objectContaining({ password: "new-password" }),
    )
    expect(src.calls.remove).not.toHaveBeenCalled()
  })

  it("reports the logins it moved when the target vault locks before the notes", async () => {
    const src = makeBitwardenVault({
      info: sourceInfo,
      logins: [
        {
          summary: { id: "l-1", title: "GitHub", username: "alice" },
          details: {
            username: "alice",
            name: "GitHub",
            uris: ["https://github.com"],
            hasCode: false,
            secretsWithheld: false,
            editable: true,
          },
          editable: {
            name: "GitHub",
            username: "alice",
            password: "pw-1",
            uris: [{ uri: "https://github.com", match: null }],
            notes: "",
            totp: "",
            customFields: [],
          },
        },
      ],
      notes: [
        {
          summary: { id: "n-1", name: "SSH Config" },
          details: {
            name: "SSH Config",
            text: "Host prod",
            customFields: [],
            withheld: false,
            editable: true,
          },
          editable: { name: "SSH Config", text: "Host prod", customFields: [] },
        },
      ],
    })
    const dst = makeBitwardenVault({ info: targetInfo })
    let targetLocked = false
    const lockedError = () => new Error("The vault is locked")
    dst.calls.save.mockImplementation(async () => {
      targetLocked = true
    })
    dst.calls.saveNote.mockImplementation(async () => {
      if (targetLocked) throw lockedError()
    })
    const listTargetItems = dst.provider.allItems
    dst.provider.allItems = async (vaultId) => {
      if (targetLocked || !listTargetItems) throw lockedError()
      return listTargetItems(vaultId)
    }
    const providers = new Providers([src.provider, dst.provider])

    const result = await batchTransferVault(providers, {
      sourceVaultId: sourceInfo.id,
      targetVaultId: targetInfo.id,
      folderId: "all",
      includeSubfolders: false,
      conflict: "skip",
      move: true,
    })

    expect(result).toEqual({
      created: 1,
      updated: 0,
      skipped: 0,
      moved: 1,
      kept: 0,
      failed: 1,
    })
    expect(src.calls.remove).toHaveBeenCalledOnce()
    expect(src.calls.remove).toHaveBeenCalledWith(sourceInfo.id, "l-1")
  })
})

/** A login of `title` whose user name, site and password may be left out, as in a vault's own list. */
function loginFixture(
  id: string,
  title: string,
  options: { username?: string; site?: string; password?: string } = {},
): ItemFixture {
  const username = options.username ?? ""
  const uris = options.site ? [options.site] : []
  return {
    summary: {
      id,
      title,
      username,
      host: options.site ? new URL(options.site).hostname : undefined,
    },
    details: {
      username,
      name: title,
      uris,
      hasCode: false,
      secretsWithheld: false,
      editable: true,
    },
    editable: {
      name: title,
      username,
      password: options.password ?? "pw",
      uris: uris.map((uri) => ({ uri, match: null })),
      notes: "",
      totp: "",
      customFields: [],
    },
  }
}

describe("a batch run against what the target already holds", () => {
  const runSkip = (providers: Providers, move = false) =>
    batchTransferVault(providers, {
      sourceVaultId: sourceInfo.id,
      targetVaultId: targetInfo.id,
      folderId: "all",
      includeSubfolders: false,
      conflict: "skip",
      move,
    })

  it("keeps originals on failed lookups and continues with the rest of a move", async () => {
    const src = makeBitwardenVault({
      info: sourceInfo,
      logins: [
        loginFixture("router", "Router", {
          username: "admin",
          site: "https://router.example",
        }),
        loginFixture("door", "Door code"),
        loginFixture("alarm", "Alarm"),
      ],
    })
    const dst = makeBitwardenVault({
      info: targetInfo,
      logins: [loginFixture("t-door", "Door code")],
    })
    vi.spyOn(dst.provider, "findExisting").mockRejectedValueOnce(
      new Error("Unavailable"),
    )
    vi.spyOn(dst.provider, "credential").mockRejectedValueOnce(
      new Error("Locked"),
    )

    const result = await runSkip(
      new Providers([src.provider, dst.provider]),
      true,
    )
    expect(result).toMatchObject({ created: 1, moved: 1, failed: 2 })
    expect(dst.calls.save).toHaveBeenCalledOnce()
    expect(src.calls.remove).toHaveBeenCalledOnce()
    expect(src.calls.remove).toHaveBeenCalledWith(sourceInfo.id, "alarm")
  })

  it("skips a login without a site or a user name that the target holds with the same password", async () => {
    const src = makeBitwardenVault({
      info: sourceInfo,
      logins: [
        loginFixture("router", "Router", { username: "admin" }),
        loginFixture("door", "Door code", { site: "https://door.example" }),
        loginFixture("alarm", "Alarm", { password: "new-code" }),
      ],
    })
    const dst = makeBitwardenVault({
      info: targetInfo,
      logins: [
        loginFixture("t-router", "router", { username: "admin" }),
        loginFixture("t-door", "Door code", { site: "https://door.example" }),
        loginFixture("t-alarm", "Alarm", { password: "old-code" }),
      ],
    })

    const result = await runSkip(new Providers([src.provider, dst.provider]))

    expect(result).toMatchObject({ created: 1, skipped: 2, failed: 0 })
    expect(dst.calls.save).toHaveBeenCalledOnce()
    expect(dst.calls.save).toHaveBeenCalledWith(
      targetInfo.id,
      expect.objectContaining({ password: "new-code" }),
      expect.any(String),
    )
  })

  it("brings the target up to date first, so a login stored there elsewhere is skipped", async () => {
    const src = makeBitwardenVault({
      info: sourceInfo,
      logins: [
        loginFixture("github", "GitHub", {
          username: "alice",
          site: "https://github.com",
        }),
      ],
    })
    const storedElsewhere = new Map<string, ExistingLogin>()
    const dst = makeBitwardenVault({
      info: targetInfo,
      existingByUrl: storedElsewhere,
    })
    dst.provider.refresh = async () => {
      storedElsewhere.set("github.com:alice", {
        loginId: "t-github",
        samePassword: true,
      })
    }

    const result = await runSkip(new Providers([src.provider, dst.provider]))

    expect(result).toMatchObject({ created: 0, skipped: 1 })
    expect(dst.calls.save).not.toHaveBeenCalled()
  })

  it("runs on the items as last synced when the refresh fails", async () => {
    const src = makeBitwardenVault({
      info: sourceInfo,
      logins: [loginFixture("router", "Router", { username: "admin" })],
    })
    const dst = makeBitwardenVault({ info: targetInfo })
    dst.provider.refresh = async () => {
      throw new Error("The server did not answer")
    }

    const result = await runSkip(new Providers([src.provider, dst.provider]))

    expect(result).toMatchObject({ created: 1, failed: 0 })
  })

  it("counts a moved login whose original stays out of the trash as kept, not failed", async () => {
    const src = makeBitwardenVault({
      info: sourceInfo,
      logins: [
        loginFixture("router", "Router", { username: "admin" }),
        loginFixture("door", "Door code", { site: "https://door.example" }),
      ],
    })
    src.calls.remove.mockRejectedValueOnce(new Error("Internal error"))
    const dst = makeBitwardenVault({ info: targetInfo })

    const result = await runSkip(
      new Providers([src.provider, dst.provider]),
      true,
    )

    expect(result).toEqual({
      created: 2,
      updated: 0,
      skipped: 0,
      moved: 1,
      kept: 1,
      failed: 0,
    })
  })
})

describe("batch reading a login Keyward may not edit", () => {
  it("reads it as a single transfer does", async () => {
    const src = makeBitwardenVault({
      info: sourceInfo,
      logins: [
        {
          summary: { id: "l-1", title: "Shared", username: "alice" },
          details: {
            username: "alice",
            uris: ["https://github.com/login", "gist.github.com"],
            hasCode: false,
            secretsWithheld: false,
            editable: false,
          },
          editable: {
            name: "Shared",
            username: "alice",
            password: "pw-1",
            uris: [],
            notes: "",
            totp: "",
            customFields: [],
          },
        },
      ],
    })
    const dst = makeBitwardenVault({ info: targetInfo })
    const providers = new Providers([src.provider, dst.provider])

    const result = await batchTransferVault(providers, {
      sourceVaultId: sourceInfo.id,
      targetVaultId: targetInfo.id,
      folderId: "all",
      includeSubfolders: false,
      conflict: "create",
      move: true,
    })

    expect(result).toMatchObject({ created: 1, moved: 0 })
    expect(dst.calls.save).toHaveBeenCalledWith(
      targetInfo.id,
      expect.objectContaining({
        username: "alice",
        password: "pw-1",
        details: expect.objectContaining({
          name: "",
          uris: [
            { uri: "https://github.com/login", match: null },
            { uri: "https://gist.github.com", match: null },
          ],
        }),
      }),
      expect.any(String),
    )
    expect(src.calls.remove).not.toHaveBeenCalled()
  })
})

describe("exportEncryptedVaultBackup", () => {
  it("exports logins (with passkeys), notes, and folders encrypted with the passphrase", async () => {
    const src = makeBitwardenVault({
      info: sourceInfo,
      folders: [{ id: "f-1", name: "Dev" }],
      logins: [
        {
          summary: {
            id: "l-1",
            title: "GitHub",
            username: "alice",
            host: "github.com",
          },
          details: {
            username: "alice",
            name: "GitHub",
            uris: ["https://github.com"],
            hasCode: false,
            hasPasskey: true,
            secretsWithheld: false,
            editable: true,
          },
          editable: {
            name: "GitHub",
            username: "alice",
            password: "pw-1",
            uris: [{ uri: "https://github.com", match: null }],
            notes: "",
            totp: "",
            customFields: [],
            folderId: "f-1",
          },
          passkeys: [SAMPLE_PASSKEY],
        },
      ],
      notes: [
        {
          summary: { id: "n-1", name: "Keys" },
          details: {
            name: "Keys",
            text: "secret note",
            customFields: [],
            withheld: false,
            editable: true,
          },
          editable: {
            name: "Keys",
            text: "secret note",
            customFields: [],
          },
        },
      ],
    })
    const providers = new Providers([src.provider])

    await expect(
      exportEncryptedVaultBackup(providers, sourceInfo.id, "short"),
    ).rejects.toThrow(/at least 8/)

    const exported = await exportEncryptedVaultBackup(
      providers,
      sourceInfo.id,
      "long-passphrase-2026",
    )
    expect(exported.loginCount).toBe(1)
    expect(exported.noteCount).toBe(1)
    expect(exported.folderCount).toBe(1)
    expect(exported.content).not.toContain("private-key-pkcs8")

    const decrypted = await decryptVaultBackup(
      JSON.parse(exported.content),
      "long-passphrase-2026",
    )
    expect(decrypted.logins[0]?.fido2Credentials).toEqual([SAMPLE_PASSKEY])
    expect(decrypted.notes[0]?.text).toBe("secret note")
  })
})

describe("lossless Bitwarden passkey transfer", () => {
  it("carries passkeys across Bitwarden vaults and blocks move on password-only update", async () => {
    const src = makeBitwardenVault({
      info: sourceInfo,
      logins: [
        {
          summary: {
            id: "l-1",
            title: "GitHub",
            username: "alice",
            host: "github.com",
          },
          details: {
            username: "alice",
            name: "GitHub",
            uris: ["https://github.com"],
            hasCode: false,
            hasPasskey: true,
            secretsWithheld: false,
            editable: true,
          },
          editable: {
            name: "GitHub",
            username: "alice",
            password: "pw-1",
            uris: [{ uri: "https://github.com", match: null }],
            notes: "note",
            totp: "",
            customFields: [],
          },
          passkeys: [SAMPLE_PASSKEY],
        },
      ],
    })
    const dst = makeBitwardenVault({
      info: targetInfo,
      existingByUrl: new Map([
        ["github.com:alice", { loginId: "dst-1", samePassword: false }],
      ]),
    })
    const providers = new Providers([src.provider, dst.provider])

    const targets = await transferTargets(providers, sourceInfo.id, "l-1")
    expect(targets.targets[0]?.omittedFields).toEqual([])

    await expect(
      transferLogin(providers, {
        sourceVaultId: sourceInfo.id,
        loginId: "l-1",
        targetVaultId: targetInfo.id,
        conflict: "update",
        move: true,
        folderId: null,
      }),
    ).rejects.toThrow(/Cannot move/)
    expect(src.calls.remove).not.toHaveBeenCalled()

    const created = await transferLogin(providers, {
      sourceVaultId: sourceInfo.id,
      loginId: "l-1",
      targetVaultId: targetInfo.id,
      conflict: "create",
      move: true,
      folderId: null,
    })
    expect(created).toEqual({ outcome: "created", moved: true })
    expect(dst.calls.save).toHaveBeenCalledWith(
      targetInfo.id,
      expect.objectContaining({
        details: expect.objectContaining({
          fido2Credentials: [SAMPLE_PASSKEY],
        }),
      }),
      undefined,
    )
    expect(src.calls.remove).toHaveBeenCalledWith(sourceInfo.id, "l-1")
  })
})
