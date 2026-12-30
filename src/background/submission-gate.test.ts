import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  NAV_MAX_WAIT_MS,
  NO_REQUEST_TIMEOUT_MS,
  REFUSAL_HOLD_MS,
  SETTLE_AFTER_OK_MS,
  SubmissionGate,
} from "./submission-gate"
import { pageModule, resetBackground, setFrame } from "./test-support"

vi.mock("./page", async () => (await import("./test-support")).pageModule)

const TAB = 12
const LOGIN_URL = "https://accounts.example.com/login"
const login = { username: "alice", password: "secret" }
const signInRequest = {
  tabId: TAB,
  url: "https://api.example.com/v1/login",
  method: "POST",
  type: "xmlhttprequest",
}

/** Makes the next page lookup wait until the returned function is called. */
function delayPageLookup(): () => void {
  const lookup = Promise.withResolvers<URL>()
  pageModule.frameUrl.mockReturnValueOnce(lookup.promise)
  return () => lookup.resolve(new URL(LOGIN_URL))
}

beforeEach(() => {
  vi.useFakeTimers()
  resetBackground()
  setFrame(TAB, 0, LOGIN_URL)
})

afterEach(() => {
  vi.useRealTimers()
})

describe("SubmissionGate", () => {
  it("passes username-only steps through immediately without waiting", async () => {
    const onReady = vi.fn()
    const gate = new SubmissionGate(onReady)
    await gate.submit(TAB, 0, { username: "alice", password: "" })
    expect(onReady).toHaveBeenCalledWith(
      TAB,
      0,
      { username: "alice", password: "" },
      new URL(LOGIN_URL),
      undefined,
    )
  })

  it("discards a submission when a same-site XHR POST fails with 4xx or 5xx", async () => {
    for (const statusCode of [400, 401, 403, 422, 500]) {
      const onReady = vi.fn()
      const gate = new SubmissionGate(onReady)
      await gate.submit(TAB, 0, login)
      gate.onBeforeRequest({
        tabId: TAB,
        url: "https://api.example.com/v1/login",
        method: "POST",
        type: "xmlhttprequest",
      })
      gate.onCompleted({
        tabId: TAB,
        url: "https://api.example.com/v1/login",
        method: "POST",
        type: "xmlhttprequest",
        statusCode,
      })
      await vi.advanceTimersByTimeAsync(NAV_MAX_WAIT_MS + 1000)
      expect(onReady).not.toHaveBeenCalled()
    }
  })

  it("flushes shortly after a 2xx same-site XHR POST succeeds", async () => {
    const onReady = vi.fn()
    const gate = new SubmissionGate(onReady)
    await gate.submit(TAB, 0, login)
    gate.onCompleted({
      tabId: TAB,
      url: "https://api.example.com/session",
      method: "POST",
      type: "xmlhttprequest",
      statusCode: 200,
    })
    expect(onReady).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(SETTLE_AFTER_OK_MS)
    expect(onReady).toHaveBeenCalledTimes(1)
  })

  it("ignores third-party POST failures and falls back after the short timeout", async () => {
    const onReady = vi.fn()
    const gate = new SubmissionGate(onReady)
    await gate.submit(TAB, 0, login)
    gate.onCompleted({
      tabId: TAB,
      url: "https://telemetry.thirdparty.net/collect",
      method: "POST",
      type: "xmlhttprequest",
      statusCode: 429,
    })
    await vi.advanceTimersByTimeAsync(NO_REQUEST_TIMEOUT_MS - 1)
    expect(onReady).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(onReady).toHaveBeenCalledTimes(1)
  })

  it("waits for the next page during a Post-Redirect-Get login and keeps the original page URL", async () => {
    const onReady = vi.fn()
    const gate = new SubmissionGate(onReady)
    await gate.submit(TAB, 0, login)
    gate.onBeforeRequest({
      tabId: TAB,
      url: LOGIN_URL,
      method: "POST",
      type: "main_frame",
    })
    gate.onBeforeRedirect({
      tabId: TAB,
      url: LOGIN_URL,
      method: "POST",
      type: "main_frame",
      statusCode: 302,
    })
    gate.onTabUpdated(TAB, "loading")
    // Redirect target loads in the tab, changing the frame URL before completion.
    setFrame(TAB, 0, "https://app.example.com/dashboard")
    gate.onCompleted({
      tabId: TAB,
      url: "https://app.example.com/dashboard",
      method: "GET",
      type: "main_frame",
      statusCode: 200,
    })
    await vi.advanceTimersByTimeAsync(NO_REQUEST_TIMEOUT_MS)
    expect(onReady).not.toHaveBeenCalled()

    // A small page completes before its content script has read its fields.
    gate.onTabUpdated(TAB, "complete")
    await vi.advanceTimersByTimeAsync(0)
    expect(onReady).not.toHaveBeenCalled()
    gate.onPageReady(TAB)
    await vi.advanceTimersByTimeAsync(0)
    expect(onReady).toHaveBeenCalledWith(
      TAB,
      0,
      login,
      new URL(LOGIN_URL),
      undefined,
    )
  })

  it("passes a login on when the page changes its address without loading another document", async () => {
    const onReady = vi.fn()
    const gate = new SubmissionGate(onReady)
    await gate.submit(TAB, 0, login)
    gate.onBeforeRequest(signInRequest)
    gate.onTabUpdated(TAB, "loading")
    gate.onTabUpdated(TAB, "complete")
    await vi.advanceTimersByTimeAsync(0)
    expect(onReady).toHaveBeenCalledTimes(1)
  })

  describe("after a sign-in that loads another page", () => {
    /** Submits the login and lets the site answer with the page at `url`, ready but still loading. */
    async function submitAndLoad(
      url: string,
      submitted: Parameters<SubmissionGate["submit"]>[2] = login,
    ) {
      const onReady = vi.fn()
      const gate = new SubmissionGate(onReady)
      await gate.submit(TAB, 0, submitted)
      gate.onBeforeRequest({ ...signInRequest, type: "main_frame" })
      gate.onTabUpdated(TAB, "loading")
      setFrame(TAB, 0, url)
      gate.onPageReady(TAB)
      await vi.advanceTimersByTimeAsync(0)
      return { gate, onReady }
    }
    const showsPasswordField = ({ empty = true } = {}) =>
      pageModule.sendToFrame.mockResolvedValueOnce({
        hasField: true,
        fillsPassword: true,
        asksForPassword: empty,
        focused: false,
      })

    it("passes the login on once the page is ready, before its pictures have loaded", async () => {
      const { onReady } = await submitAndLoad("https://app.example.com/home")
      expect(onReady).toHaveBeenCalledWith(
        TAB,
        0,
        login,
        new URL(LOGIN_URL),
        undefined,
      )
    })

    it.each([
      ["leaves it empty", true],
      ["types it once more", false],
    ])(
      "drops a login whose sign-in page asks for the password again and the user %s",
      async (_what, empty) => {
        showsPasswordField()
        const { onReady } = await submitAndLoad(`${LOGIN_URL}?error=1`)
        showsPasswordField({ empty })
        await vi.advanceTimersByTimeAsync(NAV_MAX_WAIT_MS)
        expect(onReady).not.toHaveBeenCalled()
      },
    )

    it("keeps a login when the page that asks again leads on to another by itself", async () => {
      showsPasswordField()
      const { gate, onReady } = await submitAndLoad(LOGIN_URL)
      expect(onReady).not.toHaveBeenCalled()
      gate.onTabUpdated(TAB, "complete")
      await vi.advanceTimersByTimeAsync(REFUSAL_HOLD_MS - 1)
      const home = {
        tabId: TAB,
        url: "https://app.example.com/home",
        method: "GET",
        type: "main_frame",
      }
      gate.onBeforeRequest(home)
      gate.onTabUpdated(TAB, "loading")
      gate.onCompleted({ ...home, statusCode: 200 })
      await vi.advanceTimersByTimeAsync(REFUSAL_HOLD_MS)
      expect(onReady).not.toHaveBeenCalled()
      setFrame(TAB, 0, home.url)
      gate.onPageReady(TAB)
      await vi.advanceTimersByTimeAsync(0)
      expect(onReady).toHaveBeenCalledTimes(1)
    })

    it("keeps a login when a script soon takes the password field away", async () => {
      showsPasswordField()
      const { onReady } = await submitAndLoad(LOGIN_URL)
      expect(onReady).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(REFUSAL_HOLD_MS)
      expect(onReady).toHaveBeenCalledTimes(1)
    })

    it("keeps a login when the same address shows no password field any more", async () => {
      const { onReady } = await submitAndLoad(LOGIN_URL)
      expect(onReady).toHaveBeenCalledTimes(1)
    })

    it("keeps a login when the same address shows a password it stores, as in a device's settings", async () => {
      showsPasswordField({ empty: false })
      const { onReady } = await submitAndLoad(LOGIN_URL)
      expect(onReady).toHaveBeenCalledTimes(1)
    })

    it("keeps a new password even when the page asks for one again", async () => {
      showsPasswordField()
      const { onReady } = await submitAndLoad(LOGIN_URL, {
        ...login,
        newPassword: true,
      })
      expect(onReady).toHaveBeenCalledTimes(1)
    })

    it("keeps a login while a slow site leaves its sign-in page in the tab", async () => {
      const onReady = vi.fn()
      const gate = new SubmissionGate(onReady)
      await gate.submit(TAB, 0, login)
      gate.onBeforeRequest({ ...signInRequest, type: "main_frame" })
      gate.onTabUpdated(TAB, "loading")
      showsPasswordField()
      await vi.advanceTimersByTimeAsync(NAV_MAX_WAIT_MS)
      expect(onReady).toHaveBeenCalledTimes(1)
    })

    it("does not take the page's own script starting for an answer to the login", async () => {
      const onReady = vi.fn()
      const gate = new SubmissionGate(onReady)
      await gate.submit(TAB, 0, login)
      gate.onPageReady(TAB)
      await vi.advanceTimersByTimeAsync(NO_REQUEST_TIMEOUT_MS - 1)
      expect(onReady).not.toHaveBeenCalled()
    })
  })

  it("discards on real network errors but survives ERR_ABORTED from redirects", async () => {
    const onReady = vi.fn()
    const gate = new SubmissionGate(onReady)
    await gate.submit(TAB, 0, login)
    gate.onErrorOccurred({
      tabId: TAB,
      url: "https://api.example.com/login",
      method: "POST",
      type: "xmlhttprequest",
      error: "net::ERR_CONNECTION_REFUSED",
    })
    await vi.advanceTimersByTimeAsync(NAV_MAX_WAIT_MS)
    expect(onReady).not.toHaveBeenCalled()

    await gate.submit(TAB, 0, login)
    gate.onErrorOccurred({
      tabId: TAB,
      url: "https://api.example.com/login",
      method: "POST",
      type: "xmlhttprequest",
      error: "net::ERR_ABORTED",
    })
    await vi.advanceTimersByTimeAsync(NO_REQUEST_TIMEOUT_MS)
    expect(onReady).toHaveBeenCalledTimes(1)
  })

  it("discards a submission whose request failed while its page was looked up", async () => {
    const onReady = vi.fn()
    const gate = new SubmissionGate(onReady)
    const answerLookup = delayPageLookup()
    const submitting = gate.submit(TAB, 0, login)
    gate.onBeforeRequest(signInRequest)
    gate.onCompleted({ ...signInRequest, statusCode: 401 })
    answerLookup()
    await submitting
    await vi.advanceTimersByTimeAsync(NAV_MAX_WAIT_MS)
    expect(onReady).not.toHaveBeenCalled()
  })

  it("flushes shortly after a request that succeeded while the page was looked up", async () => {
    const onReady = vi.fn()
    const gate = new SubmissionGate(onReady)
    const answerLookup = delayPageLookup()
    const submitting = gate.submit(TAB, 0, login)
    gate.onBeforeRequest(signInRequest)
    gate.onCompleted({ ...signInRequest, statusCode: 200 })
    answerLookup()
    await submitting
    await vi.advanceTimersByTimeAsync(SETTLE_AFTER_OK_MS)
    expect(onReady).toHaveBeenCalledTimes(1)
  })

  it("leaves out the requests of a tab from before the submission", async () => {
    const onReady = vi.fn()
    const gate = new SubmissionGate(onReady)
    gate.onCompleted({ ...signInRequest, statusCode: 401 })
    const answerLookup = delayPageLookup()
    const submitting = gate.submit(TAB, 0, login)
    answerLookup()
    await submitting
    await vi.advanceTimersByTimeAsync(NO_REQUEST_TIMEOUT_MS)
    expect(onReady).toHaveBeenCalledTimes(1)
  })
})
