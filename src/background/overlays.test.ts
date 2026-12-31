import { beforeEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import type { Sender } from "@/lib/messaging"
import { expectErrorCode } from "@/lib/test-support"
import { menuSessions } from "./overlays"

const TAB = 3
const senderIn = (frameId: number) =>
  ({ tab: { id: TAB }, frameId, kind: "menu" }) as unknown as Sender

beforeEach(() => fakeBrowser.reset())

describe("overlay sessions", () => {
  it("lets the first frame with the token claim the session, and only that frame afterwards", async () => {
    await menuSessions.set({
      tabId: TAB,
      frameId: 0,
      token: "secret",
      overlayFrameId: null,
      kind: "login",
    })
    await expect(
      menuSessions.claim(senderIn(5), "secret"),
    ).resolves.toMatchObject({
      overlayFrameId: 5,
    })
    await expect(
      menuSessions.claim(senderIn(5), "secret"),
    ).resolves.toMatchObject({
      overlayFrameId: 5,
    })
    await expectErrorCode(
      menuSessions.claim(senderIn(6), "secret"),
      "forbidden",
    )
  })

  it("refuses a wrong or empty token without claiming the session", async () => {
    await menuSessions.set({
      tabId: TAB,
      frameId: 0,
      token: "secret",
      overlayFrameId: null,
      kind: "login",
    })
    await expectErrorCode(menuSessions.claim(senderIn(5), "guess"), "forbidden")
    await expectErrorCode(menuSessions.claim(senderIn(5), ""), "forbidden")
    await expectErrorCode(
      menuSessions.claim(senderIn(5), undefined),
      "forbidden",
    )
    expect((await menuSessions.get(TAB))?.overlayFrameId).toBeNull()
  })

  it("refuses an empty token even when the session has none", async () => {
    await menuSessions.set({
      tabId: TAB,
      frameId: 0,
      token: "",
      overlayFrameId: null,
      kind: "login",
    })
    await expectErrorCode(menuSessions.claim(senderIn(5), ""), "forbidden")
  })

  it("reports a closed overlay when there is no session", async () => {
    await expectErrorCode(
      menuSessions.claim(senderIn(5), "secret"),
      "overlay.closed",
    )
  })
})

describe("stored overlay sessions", () => {
  it("count a stored value that is not a session as none", async () => {
    await fakeBrowser.storage.session.set({
      [`overlay.menu.${TAB}`]: { tabId: TAB, token: 5, kind: "login" },
      "overlay.menu.4": { tabId: 4, frameId: 0, token: "t", kind: "login" },
    })
    expect(await menuSessions.get(TAB)).toBeNull()
    expect(await menuSessions.all()).toEqual([])
    await expectErrorCode(
      menuSessions.claim(senderIn(5), "secret"),
      "overlay.closed",
    )
  })
})
