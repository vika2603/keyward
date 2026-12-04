import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { BitwardenProvider } from "./bitwarden-provider"
import { sdk, seedUnlockedAccount, testVaultCrypto } from "./test-sdk"

const SERVER = "https://vault.example.test"

const userKey = sdk.make_user_key_aes256_cbc_hmac()
const enc = (text: string) => sdk.symmetric_encrypt_string(text, userKey)

function loginCipher(id: string, name: string) {
  return {
    Id: id,
    Type: 1,
    Edit: true,
    Reprompt: 0,
    Name: enc(name),
    Login: {
      Username: enc(`${id}@example.test`),
      Password: enc("secret"),
      Uris: [{ Uri: enc(`https://${id}.example.test`), Match: null }],
    },
  }
}

function syncReply(ciphers: Record<string, unknown>[]): Response {
  return Response.json({ Profile: {}, Folders: [], Ciphers: ciphers })
}

/** A fetch that never answers, failing only when its request is aborted, as the browser's does. */
function unanswered(_url: string, init: RequestInit = {}): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(init.signal?.reason))
  })
}

beforeEach(() => {
  fakeBrowser.reset()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("VaultCache sync", () => {
  it("syncs again after a sync whose server did not answer", async () => {
    const { accountId, vaultId } = await seedUnlockedAccount({
      server: SERVER,
      userId: "user-timeout",
      userKey,
    })
    const fetchMock = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockImplementationOnce(unanswered)
      .mockImplementation(async (url) =>
        url.endsWith("/sync")
          ? syncReply([loginCipher("login-1", "First")])
          : new Response("null"),
      )
    vi.stubGlobal("fetch", fetchMock)
    const provider = new BitwardenProvider(async () => testVaultCrypto)
    vi.useFakeTimers()

    const first = provider.sync(accountId).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await first).toMatchObject({ code: "network" })

    vi.useRealTimers()
    await provider.sync(accountId)
    const { logins } = await provider.allItems(vaultId)
    expect(logins.map((login) => login.id)).toEqual(["login-1"])
  })
})
