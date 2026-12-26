import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  folderSubtreeIds,
  nestedFolderChoices,
} from "@/components/keyward/folder-tree"
import { recordAt } from "@/lib/guards"
import { accountIdOf } from "./account-store"
import { BitwardenProvider } from "./bitwarden-provider"
import { sdk, seedUnlockedAccount, testVaultCrypto } from "./test-sdk"
import { vaultIdOf } from "./vault-id"

const SERVER = "https://vault.example.test"
const ACCOUNT_ID = accountIdOf(SERVER, "user-p4")
const VAULT = vaultIdOf(ACCOUNT_ID)

const userKey = sdk.make_user_key_aes256_cbc_hmac()
const orgKey = sdk.make_user_key_aes256_cbc_hmac()
const privateKey = sdk.rsa_generate_keypair()
const encUser = (text: string) => sdk.symmetric_encrypt_string(text, userKey)
const decUser = (value: unknown) =>
  sdk.symmetric_decrypt_string(String(value), userKey)
const encOrg = (text: string) => sdk.symmetric_encrypt_string(text, orgKey)
const decOrg = (value: unknown) =>
  sdk.symmetric_decrypt_string(String(value), orgKey)

const syncData = {
  Profile: {
    PrivateKey: sdk.wrap_decapsulation_key(privateKey, userKey),
    Organizations: [
      {
        Id: "org-1",
        Name: "Acme Corp",
        Key: sdk.encapsulate_key_unsigned(
          orgKey,
          sdk.rsa_extract_public_key(privateKey),
        ),
      },
    ],
  },
  Folders: [
    { Id: "f-root", Name: encUser("Work") },
    { Id: "f-child", Name: encUser("Work/Infra") },
  ],
  Collections: [
    {
      Id: "col-eng",
      OrganizationId: "org-1",
      Name: encOrg("Engineering"),
    },
    {
      Id: "col-ops",
      OrganizationId: "org-1",
      Name: encOrg("Operations"),
    },
  ],
  Ciphers: [
    {
      Id: "login-1",
      Type: 1,
      Edit: true,
      Reprompt: 0,
      FolderId: "f-root",
      Name: encUser("Portal"),
      Notes: encUser("old note"),
      Login: {
        Username: encUser("alice"),
        Password: encUser("pw-1"),
        Uris: [{ Uri: encUser("https://portal.example"), Match: null }],
        Fido2Credentials: [{ CredentialId: "pk-1" }],
      },
      PasswordHistory: [
        { Password: encUser("older"), LastUsedDate: "2025-01-01T00:00:00Z" },
      ],
    },
    {
      Id: "note-1",
      Type: 2,
      Edit: true,
      Reprompt: 0,
      FolderId: null,
      Name: encUser("Runbook"),
      Notes: encUser("step 1"),
      SecureNote: { Type: 0 },
    },
    {
      Id: "archived-1",
      Type: 1,
      Edit: true,
      Reprompt: 0,
      ArchivedDate: "2026-10-01T00:00:00.000Z",
      Name: encUser("Legacy App"),
      Login: {
        Username: encUser("olduser"),
        Password: encUser("oldpw"),
        Uris: [{ Uri: encUser("https://legacy.example"), Match: null }],
      },
    },
  ],
}

const requests: { method: string; url: string; body: unknown }[] = []

beforeEach(async () => {
  fakeBrowser.reset()
  requests.length = 0
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL, init: RequestInit = {}) => {
      const target = String(url)
      const method = init.method ?? "GET"
      const body = typeof init.body === "string" ? JSON.parse(init.body) : null
      requests.push({ method, url: target, body })
      if (method === "DELETE") return new Response(null, { status: 200 })
      if (target.endsWith("/folders") && method === "POST")
        return Response.json({
          Id: "f-new",
          Name: (body as { name: string }).name,
        })
      if (target.includes("/sync")) return Response.json(syncData)
      return Response.json({})
    }),
  )
  await seedUnlockedAccount({
    server: SERVER,
    userId: "user-p4",
    email: "p4@example.test",
    userKey,
    syncData,
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("nested folders, folder CRUD, organizations, reprompt, clone, and archive", () => {
  it("rejects personal items, missing targets, and membership changes without write access", async () => {
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    await expect(
      provider.addToCollection(VAULT, "login-1", "col-eng"),
    ).rejects.toMatchObject({ code: "notEditable" })
    await expect(
      provider.addToCollection(VAULT, "note-1", "unknown"),
    ).rejects.toMatchObject({ code: "notFound" })
    expect(requests.filter((request) => request.method === "PUT")).toEqual([])
  })

  it("rechecks access before adding an organization note and only sends its memberships", async () => {
    const note = {
      Id: "org-note",
      Type: 2,
      Reprompt: 0,
      Edit: true,
      OrganizationId: "org-1",
      CollectionIds: ["col-eng"],
      Name: encOrg("Shared note"),
      Notes: encOrg("private text"),
      SecureNote: { Type: 0 },
    }
    await seedUnlockedAccount({
      server: SERVER,
      userId: "user-p4",
      email: "p4@example.test",
      userKey,
      syncData: {
        ...syncData,
        Ciphers: [note],
        Collections: [
          ...syncData.Collections,
          {
            Id: "col-read",
            OrganizationId: "org-1",
            Name: encOrg("Read only"),
            ReadOnly: true,
          },
        ],
      },
    })
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    const add = () => provider.addToCollection(VAULT, "org-note", "col-ops")
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    await expect(
      provider.addToCollection(VAULT, "org-note", "col-read"),
    ).rejects.toMatchObject({ code: "notEditable" })
    expect(fetch).not.toHaveBeenCalled()
    for (const change of [
      { Edit: false },
      { ViewPassword: false },
      { OrganizationId: "other" },
      { ArchivedDate: "2026-01-01" },
      { DeletedDate: "2026-01-01" },
      { Reprompt: 1 },
    ]) {
      fetch.mockResolvedValueOnce(Response.json({ ...note, ...change }))
      await expect(add()).rejects.toMatchObject({ code: "notEditable" })
    }
    fetch.mockResolvedValueOnce(Response.json({ ...note, CollectionIds: null }))
    await expect(add()).rejects.toMatchObject({ code: "bitwarden.noData" })
    expect(fetch.mock.calls.every(([url]) => url.endsWith("/details"))).toBe(
      true,
    )
    const updated = { ...note, CollectionIds: ["col-eng", "col-ops"] }
    fetch
      .mockResolvedValueOnce(Response.json(note))
      .mockResolvedValueOnce(Response.json(updated))
    await add()
    expect(fetch).toHaveBeenLastCalledWith(
      `${SERVER}/api/ciphers/org-note/collections`,
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ collectionIds: updated.CollectionIds }),
      }),
    )
    expect(
      (await provider.allItems(VAULT)).notes?.[0]?.grouping?.collectionIds,
    ).toEqual(updated.CollectionIds)
    fetch.mockClear().mockResolvedValueOnce(Response.json(updated))
    await add()
    expect(fetch).toHaveBeenCalledTimes(1)
    const remove = () =>
      provider.removeFromCollection(VAULT, "org-note", "col-ops")
    fetch
      .mockClear()
      .mockResolvedValueOnce(
        Response.json({ ...note, CollectionIds: ["col-ops", "hidden"] }),
      )
    await expect(remove()).rejects.toMatchObject({ code: "notEditable" })
    expect(fetch).toHaveBeenCalledTimes(1)
    const remaining = { ...note, CollectionIds: ["col-eng", "hidden"] }
    fetch
      .mockResolvedValueOnce(
        Response.json({
          ...note,
          CollectionIds: ["col-eng", "col-ops", "hidden"],
        }),
      )
      .mockResolvedValueOnce(Response.json(remaining))
    await remove()
    expect(fetch).toHaveBeenLastCalledWith(
      `${SERVER}/api/ciphers/org-note/collections`,
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ collectionIds: remaining.CollectionIds }),
      }),
    )
    expect(
      (await provider.allItems(VAULT)).notes?.[0]?.grouping?.collectionIds,
    ).toEqual(remaining.CollectionIds)
  })

  it("formats slash-delimited folders as a sorted nested tree and matches descendants", () => {
    const folders = [
      { id: "3", name: "Work/Infra/Prod" },
      { id: "1", name: "Personal" },
      { id: "2", name: "Work" },
      { id: "4", name: "Work/Infra" },
    ]
    const choices = nestedFolderChoices(folders)
    expect(choices.map((c) => [c.id, c.depth, c.leafName])).toEqual([
      ["1", 0, "Personal"],
      ["2", 0, "Work"],
      ["4", 1, "Infra"],
      ["3", 2, "Prod"],
    ])
    expect(folderSubtreeIds(folders, "2")).toEqual(new Set(["2", "4", "3"]))
    expect(folderSubtreeIds(folders, "4")).toEqual(new Set(["4", "3"]))
  })

  it("refreshes the folder tree after a delete overlaps an older sync", async () => {
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    const started = Promise.withResolvers<void>()
    const deleted = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    let removed = false
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      if (init.method === "DELETE") {
        removed = true
        deleted.resolve()
        return new Response(null)
      }
      if (!url.includes("/sync")) return Response.json({})
      if (removed)
        return Response.json({ ...syncData, Folders: [syncData.Folders[0]] })
      started.resolve()
      await release.promise
      return Response.json(syncData)
    })
    const sync = provider.sync(ACCOUNT_ID)
    await started.promise
    const deletion = provider.deleteFolder(VAULT, "f-child")
    await deleted.promise
    release.resolve()
    await Promise.all([sync, deletion])
    expect(
      (await provider.groups(VAULT)).folders.map((folder) => folder.id),
    ).toEqual(["f-root"])
  })

  it("supports folder create, rename, and delete with user-key encryption", async () => {
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    const created = await provider.createFolder(VAULT, "Work/Finance")
    expect(created).toEqual({ id: "f-new", name: "Work/Finance" })
    const post = requests.find(
      (r) => r.method === "POST" && r.url.endsWith("/folders"),
    )
    expect(decUser((post?.body as { name: string } | undefined)?.name)).toBe(
      "Work/Finance",
    )

    await provider.renameFolder(VAULT, "f-root", "Company")
    const put = requests.find(
      (r) => r.method === "PUT" && r.url.endsWith("/folders/f-root"),
    )
    expect(decUser((put?.body as { name: string } | undefined)?.name)).toBe(
      "Company",
    )

    await provider.deleteFolder(VAULT, "f-child")
    expect(
      requests.some(
        (r) => r.method === "DELETE" && r.url.endsWith("/folders/f-child"),
      ),
    ).toBe(true)
  })

  it("creates organization logins and notes encrypted with the org key and collectionIds", async () => {
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    await provider.save(VAULT, {
      url: new URL("https://org.example"),
      username: "ops",
      password: "org-password",
      details: {
        name: "Org App",
        notes: "shared",
        totp: "",
        customFields: [],
        folderId: "f-root",
        reprompt: true,
        organizationId: "org-1",
        collectionIds: ["col-eng", "col-ops"],
      },
    })
    const req = requests.find(
      (r) => r.method === "POST" && r.url.endsWith("/ciphers/create"),
    )
    expect(req).toBeDefined()
    const payload = req?.body as {
      cipher: Record<string, unknown>
      collectionIds: string[]
    }
    expect(payload.collectionIds).toEqual(["col-eng", "col-ops"])
    expect(payload.cipher.organizationId).toBe("org-1")
    expect(payload.cipher.reprompt).toBe(1)
    expect(decOrg(payload.cipher.name)).toBe("Org App")
    expect(
      decOrg((payload.cipher.login as Record<string, unknown>).password),
    ).toBe("org-password")

    // Creating an org item without any collection is rejected.
    await expect(
      provider.saveNote(VAULT, {
        name: "Bad Org Note",
        text: "body",
        customFields: [],
        organizationId: "org-1",
        collectionIds: [],
      }),
    ).rejects.toMatchObject({ code: "invalidInput" })
  })

  it("preserves the folder and sends each valid collection once when saving an organization note", async () => {
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    await provider.saveNote(VAULT, {
      name: "Deployment",
      text: "Steps",
      customFields: [],
      folderId: "f-child",
      organizationId: "org-1",
      collectionIds: ["col-eng", "missing", "col-eng"],
    })
    const creates = requests.filter((request) => request.method === "POST")
    expect(creates).toHaveLength(1)
    expect(creates[0]?.url).toMatch(/\/ciphers\/create$/)
    const body = creates[0]?.body
    expect(body).toMatchObject({
      collectionIds: ["col-eng"],
      cipher: { type: 2, folderId: "f-child", organizationId: "org-1" },
    })
    const cipher = recordAt(body, "cipher")
    expect(decOrg(cipher?.name)).toBe("Deployment")
    expect(decOrg(cipher?.notes)).toBe("Steps")
  })

  it("edits login and note folderId and reprompt", async () => {
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    await provider.edit(VAULT, "login-1", {
      folderId: "f-child",
      reprompt: true,
    })
    const loginPut = requests.find(
      (r) => r.method === "PUT" && r.url.endsWith("/ciphers/login-1"),
    )
    expect(loginPut?.body).toMatchObject({ folderId: "f-child", reprompt: 1 })

    await provider.editNote(VAULT, "note-1", {
      name: "Runbook",
      text: "step 1",
      customFields: [],
      folderId: "f-root",
      reprompt: true,
    })
    const notePut = requests.find(
      (r) => r.method === "PUT" && r.url.endsWith("/ciphers/note-1"),
    )
    expect(notePut?.body).toMatchObject({ folderId: "f-root", reprompt: 1 })
  })

  it("clones an item while stripping passkeys and password history", async () => {
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    await provider.clone(VAULT, "login-1")
    const req = requests.find(
      (r) => r.method === "POST" && r.url.endsWith("/ciphers"),
    )
    const body = req?.body as Record<string, unknown>
    expect(decUser(body.name)).toBe("Portal - Clone")
    expect(body.passwordHistory).toBeUndefined()
    expect(
      (body.login as Record<string, unknown>).fido2Credentials,
    ).toBeUndefined()
  })

  it("opens archived logins in the popup but never as a page match or a note", async () => {
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    const page = new URL("https://legacy.example/")
    expect((await provider.details(VAULT, "archived-1", null)).name).toBe(
      "Legacy App",
    )
    await expect(
      provider.credential(VAULT, "archived-1", page),
    ).rejects.toMatchObject({ code: "notFound" })
    await expect(provider.note(VAULT, "archived-1")).rejects.toMatchObject({
      code: "notFound",
    })
  })

  it("lists archived items and supports archive and unarchive", async () => {
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    const all = await provider.allItems(VAULT)
    expect(all.archived?.map((i) => i.id)).toEqual(["archived-1"])
    expect(all.logins.map((i) => i.id)).toEqual(["login-1"])

    await provider.archive(VAULT, "login-1")
    expect(
      requests.some(
        (r) => r.method === "PUT" && r.url.endsWith("/ciphers/login-1/archive"),
      ),
    ).toBe(true)

    await provider.unarchive(VAULT, "archived-1")
    expect(
      requests.some(
        (r) =>
          r.method === "PUT" && r.url.endsWith("/ciphers/archived-1/unarchive"),
      ),
    ).toBe(true)
  })
})
