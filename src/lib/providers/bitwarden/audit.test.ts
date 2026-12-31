import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { BitwardenProvider } from "./bitwarden-provider"
import { loginFixtures, seedUnlockedAccount, testVaultCrypto } from "./test-sdk"

const SERVER = "https://vault.example.test"

const { userKey, login } = loginFixtures({ omitMatch: true })

const reused = "k9#Tv!82qM$pL4@wX7zN"
const syncData = {
  Profile: { Organizations: [] },
  Folders: [],
  Collections: [],
  Ciphers: [
    login(
      "weak-http",
      "Legacy Admin",
      "admin",
      "password123",
      "http://legacy.example.com/login",
    ),
    login("reused-1", "App One", "alice", reused, "https://one.example.com"),
    login("reused-2", "App Two", "alice", reused, "https://two.example.com"),
    login(
      "strong-unique",
      "Bank",
      "alice",
      "9rF&5yH*1uJ^6iK(0oP)8aS!",
      "https://bank.example.com",
    ),
    {
      ...login(
        "reprompt-weak",
        "Protected",
        "root",
        "123456",
        "http://protected.example.com",
      ),
      Reprompt: 1,
    },
    {
      ...login(
        "trashed-weak",
        "Trashed",
        "old",
        "123456",
        "http://old.example.com",
      ),
      DeletedDate: "2025-05-01T00:00:00Z",
    },
  ],
}

let provider: BitwardenProvider

beforeEach(async () => {
  fakeBrowser.reset()
  await seedUnlockedAccount({
    server: SERVER,
    userId: "user-p5",
    email: "alice@example.test",
    name: "Alice",
    userKey,
    syncData,
  })
  provider = new BitwardenProvider(async () => testVaultCrypto)
})

describe("BitwardenProvider local securityAudit", () => {
  it("flags weak, reused, and HTTP items locally without making any network requests", async () => {
    const fetchMock = vi.fn(() => {
      throw new Error("securityAudit must stay 100% local")
    })
    vi.stubGlobal("fetch", fetchMock)

    const report = await provider.securityAudit()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(report.totalChecked).toBe(4)
    expect(report.weak.map((f) => f.login.id)).toEqual(["weak-http"])
    expect(report.weak[0]?.changePasswordUrl).toBe(
      "https://legacy.example.com/.well-known/change-password",
    )
    expect(report.reused.map((f) => f.login.id).sort()).toEqual([
      "reused-1",
      "reused-2",
    ])
    expect(report.reused[0]?.reuseCount).toBe(2)
    expect(report.insecureHttp.map((f) => f.login.id)).toEqual(["weak-http"])
  })
})
