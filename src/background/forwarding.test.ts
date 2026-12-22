import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { defaultGeneratorChoices, generatorChoicesItem } from "@/lib/generator"
import { clearSession } from "@/lib/providers/bitwarden/account-store"
import { BitwardenProvider } from "@/lib/providers/bitwarden/bitwarden-provider"
import {
  sdk,
  seedUnlockedAccount,
  testVaultCrypto,
} from "@/lib/providers/bitwarden/test-sdk"
import { ForwardingStore } from "./forwarding"
import { prepareSignup, signupOffer } from "./signup"

const API_KEY = "sl-api-key-for-tests"
const settings = { apiKey: API_KEY, domain: "", baseUrl: "" }

function setUp() {
  const bitwarden = new BitwardenProvider(async () => testVaultCrypto)
  return { bitwarden, store: new ForwardingStore(bitwarden) }
}

async function storedText(area: "local" | "session"): Promise<string> {
  return JSON.stringify(await fakeBrowser.storage[area].get(null))
}

beforeEach(() => {
  fakeBrowser.reset()
})

describe("email forwarding settings with a Bitwarden account", () => {
  it("keeps the API key encrypted with the account's key", async () => {
    const { store } = setUp()
    await seedUnlockedAccount({
      userId: "user-1",
      userKey: sdk.make_user_key_aes256_cbc_hmac(),
    })
    await store.save("simplelogin", settings)
    expect(await storedText("local")).not.toContain(API_KEY)
    expect(await storedText("session")).not.toContain(API_KEY)
    expect((await store.settings("simplelogin")).apiKey).toBe(API_KEY)
  })

  it("gives each service only its own key", async () => {
    const { store } = setUp()
    await seedUnlockedAccount({
      userId: "user-1",
      userKey: sdk.make_user_key_aes256_cbc_hmac(),
    })
    await store.save("simplelogin", settings)
    expect((await store.settings("addyio")).apiKey).toBe("")
  })

  it("reads and saves nothing while the account is locked", async () => {
    const { store } = setUp()
    const { accountId } = await seedUnlockedAccount({
      userId: "user-1",
      userKey: sdk.make_user_key_aes256_cbc_hmac(),
    })
    await store.save("simplelogin", settings)
    await clearSession(accountId)
    const view = await store.view()
    expect(view.keeper).toBe("bitwarden")
    expect(view.saved).toBeNull()
    await expect(store.settings("simplelogin")).rejects.toMatchObject({
      code: "locked",
    })
    await expect(store.save("simplelogin", settings)).rejects.toMatchObject({
      code: "locked",
    })
  })

  it("removes the encrypted settings when the account signs out", async () => {
    const { bitwarden, store } = setUp()
    const { accountId } = await seedUnlockedAccount({
      userId: "user-1",
      userKey: sdk.make_user_key_aes256_cbc_hmac(),
    })
    await store.save("simplelogin", settings)
    const before = await storedText("local")
    await bitwarden.signOut(accountId)
    expect(before).toContain("bitwarden.secrets.")
    expect(await storedText("local")).not.toContain("bitwarden.secrets.")
  })

  it("keeps the settings of each account apart", async () => {
    const { store } = setUp()
    await seedUnlockedAccount({
      userId: "user-1",
      userKey: sdk.make_user_key_aes256_cbc_hmac(),
    })
    const { accountId: second } = await seedUnlockedAccount({
      userId: "user-2",
      userKey: sdk.make_user_key_aes256_cbc_hmac(),
    })
    await store.save("simplelogin", settings, second)
    expect((await store.settings("simplelogin", second)).apiKey).toBe(API_KEY)
    expect((await store.settings("simplelogin")).apiKey).toBe("")
  })
})

describe("email forwarding settings without a Bitwarden account", () => {
  it("keeps them for the browser session only", async () => {
    const { store } = setUp()
    await store.save("simplelogin", settings)
    expect(await storedText("local")).not.toContain(API_KEY)
    expect((await store.view()).keeper).toBe("session")
    expect((await store.settings("simplelogin")).apiKey).toBe(API_KEY)
  })
})

it("only creates an alias on the explicitly selected service and page", async () => {
  const { store } = setUp()
  await store.save("simplelogin", settings)
  const page = new URL("https://shop.example.test/signup")
  const session = {
    token: "signup",
    tabId: 3,
    frameId: 0,
    overlayFrameId: 1,
    kind: "login",
    newPassword: true,
    suggestionPage: page.href,
    fieldRules: {
      minLength: null,
      maxLength: null,
      rules: null,
      signup: { email: true, username: false },
    },
  } as const
  const fetchAlias = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(Response.json({ email: "alias@example.test" }))
  try {
    await generatorChoicesItem.setValue({
      ...defaultGeneratorChoices,
      username: {
        ...defaultGeneratorChoices.username,
        type: "forwarded",
        forwardingService: "simplelogin",
      },
    })
    const offer = await signupOffer(session, page)
    expect(offer).toEqual({ username: false, email: "simplelogin" })
    expect(await signupOffer({ ...session, frameId: 2 }, page)).toBeUndefined()
    expect(
      await signupOffer(session, new URL("http://shop.example.test")),
    ).toBeUndefined()
    await expect(
      prepareSignup(
        session,
        new URL("https://other.example.test/signup"),
        offer,
        store,
      ),
    ).rejects.toMatchObject({ code: "pageChanged" })
    await expect(
      prepareSignup(
        session,
        page,
        { username: false, email: "fastmail" },
        store,
      ),
    ).rejects.toMatchObject({ code: "pageChanged" })
    expect(fetchAlias).not.toHaveBeenCalled()
    expect(await prepareSignup(session, page, offer, store)).toEqual({
      email: "alias@example.test",
      token: "signup",
    })
    expect(fetchAlias).toHaveBeenCalledTimes(1)
  } finally {
    fetchAlias.mockRestore()
  }
})
