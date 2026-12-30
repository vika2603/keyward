import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { generatePassphrase, WORDS_MAX } from "@/lib/generator"
import type { Sender } from "@/lib/messaging"
import type { BackgroundApi } from "./api"
import { copyText } from "./clipboard"
import { createHandlers } from "./handlers"
import {
  addHistory,
  addWhenSettled,
  clearHistory,
  listHistory,
  SETTLE_DELAY_MS,
  settleNow,
} from "./history"
import { HttpAuth } from "./http-auth"
import { PasskeyPrompt } from "./passkey-prompt"
import { fakeProviders, idleNamedProviders, pageModule } from "./test-support"

vi.mock("./page", async () => (await import("./test-support")).pageModule)
vi.mock("./clipboard", () => ({ copyText: vi.fn(async () => {}) }))

const { providers } = fakeProviders([])
const named = idleNamedProviders()
const handlers = createHandlers(
  providers,
  named,
  new HttpAuth(
    providers,
    async () => {},
    async () => {},
  ),
  undefined,
  new PasskeyPrompt(providers, async () => {}),
)
const popup = { kind: "popup", activityId: 17 } as Sender

function request<Type extends keyof BackgroundApi>(
  type: Type,
  payload: BackgroundApi[Type]["payload"],
): Promise<BackgroundApi[Type]["result"]> {
  return Promise.resolve(handlers[type].handle(payload as never, popup))
}

beforeEach(async () => {
  fakeBrowser.reset()
  vi.clearAllMocks()
  await clearHistory()
  pageModule.activeTab.mockResolvedValue({
    id: 7,
    url: "https://example.com/signup",
  })
})

afterEach(() => {
  vi.useRealTimers()
})

describe("values the generator shows", () => {
  it.each(["timer", "open"])(
    "does not restore entries after Clear during a host lookup (%s)",
    async (trigger) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
      let finish = () => {}
      const lookup = new Promise<string>((resolve) => {
        finish = () => resolve("example.test")
      })
      addWhenSettled("pending", "password", () => lookup)
      const settling =
        trigger === "open"
          ? settleNow()
          : vi.advanceTimersByTime(SETTLE_DELAY_MS)
      const clearing = clearHistory()
      finish()
      await Promise.all([settling, clearing])
      await vi.advanceTimersByTimeAsync(SETTLE_DELAY_MS)
      expect(await listHistory()).toEqual([])
    },
  )

  it("keeps values generated on opening or on request at once, in the order shown", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    await request("generator.shown", {
      value: "opened-value",
      kind: "password",
    })
    await request("generator.shown", {
      value: "dragged-value",
      kind: "password",
      settle: true,
    })
    await request("generator.shown", {
      value: "regenerated-value",
      kind: "password",
    })
    await vi.advanceTimersByTimeAsync(SETTLE_DELAY_MS)
    expect(await listHistory()).toMatchObject([
      { value: "regenerated-value", kind: "password", host: "example.com" },
      { value: "opened-value", kind: "password", host: "example.com" },
    ])
  })

  it("keeps only the value an option change stops at, with its kind and the page's host", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    for (const value of ["first-value", "second-value", "settled-value"]) {
      await request("generator.shown", {
        value,
        kind: "passphrase",
        settle: true,
      })
      await vi.advanceTimersByTimeAsync(SETTLE_DELAY_MS / 2)
    }
    expect(await listHistory()).toEqual([])

    await vi.advanceTimersByTimeAsync(SETTLE_DELAY_MS)
    await vi.waitFor(async () => expect(await listHistory()).toHaveLength(1))
    expect(await listHistory()).toMatchObject([
      { value: "settled-value", kind: "passphrase", host: "example.com" },
    ])
  })

  it("keeps a value copied before it settles, once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    await request("generator.shown", {
      value: "copied-name",
      kind: "username",
      settle: true,
    })
    await request("generator.shown", { value: "copied-name", kind: "username" })
    await request("generator.shown", {
      value: "later-name",
      kind: "username",
      settle: true,
    })
    expect(await listHistory()).toMatchObject([
      { value: "copied-name", kind: "username" },
    ])

    await vi.advanceTimersByTimeAsync(SETTLE_DELAY_MS)
    await vi.waitFor(async () => expect(await listHistory()).toHaveLength(2))
    expect((await listHistory()).map((entry) => entry.value)).toEqual([
      "later-name",
      "copied-name",
    ])
  })

  it("lists a value that has not settled yet when the history opens", async () => {
    await request("generator.shown", {
      value: "just-shown",
      kind: "password",
      settle: true,
    })
    expect(await request("history.list", null)).toMatchObject([
      { value: "just-shown", kind: "password" },
    ])
  })

  it("copies and keeps a passphrase of the most and longest words", async () => {
    const passphrase = generatePassphrase(
      {
        words: WORDS_MAX,
        separator: "-",
        capitalize: true,
        includeNumber: true,
      },
      ["ninelongs"],
    )
    await request("generator.shown", { value: passphrase, kind: "passphrase" })
    await request("generator.copy", { password: passphrase })
    expect(copyText).toHaveBeenCalledWith(passphrase, true, 17)
    expect(await listHistory()).toMatchObject([
      { value: passphrase, kind: "passphrase" },
    ])
  })
})

describe("the history", () => {
  it("outlasts the browser session", async () => {
    await addHistory("kept-value", "example.com")
    await fakeBrowser.storage.session.clear()
    expect(await listHistory()).toMatchObject([
      { value: "kept-value", host: "example.com" },
    ])
  })

  it("keeps every value added at the same time", async () => {
    const values = ["first-value", "second-value", "third-value"]
    await Promise.all(values.map((value) => addHistory(value, null)))
    expect((await listHistory()).map((entry) => entry.value)).toEqual(
      [...values].reverse(),
    )
  })

  it("adds a value already listed only once", async () => {
    for (const value of ["first-value", "second-value", "first-value"]) {
      await addHistory(value, null)
    }
    expect((await listHistory()).map((entry) => entry.value)).toEqual([
      "second-value",
      "first-value",
    ])
  })

  it("leaves out a stored entry it cannot read and keeps the others", async () => {
    const entry = {
      id: "entry-1",
      value: "kept-value",
      kind: "passphrase",
      host: null,
      at: 1,
    }
    await fakeBrowser.storage.local.set({
      "generator.history": [
        entry,
        { ...entry, id: "entry-2", kind: "pin" },
        { ...entry, id: "entry-3", value: 42 },
        "a value",
      ],
    })
    expect(await listHistory()).toEqual([entry])
  })

  it("keeps the newest 200 entries", async () => {
    for (let index = 1; index <= 205; index++) {
      await addHistory(`password-${index}`, null)
    }
    const values = (await listHistory()).map((entry) => entry.value)
    expect(values).toHaveLength(200)
    expect(values[0]).toBe("password-205")
    expect(values.at(-1)).toBe("password-6")
  })

  it("copies a username without clearing it from the clipboard later", async () => {
    await addHistory("generated-name", null, "username")
    await addHistory("generated-passphrase", null, "passphrase")
    await addHistory("generated-password", null, "password")
    for (const entry of await listHistory()) {
      await request("history.copy", { id: entry.id })
    }
    expect(vi.mocked(copyText).mock.calls).toEqual([
      ["generated-password", true, 17],
      ["generated-passphrase", true, 17],
      ["generated-name", false, 17],
    ])
  })
})
