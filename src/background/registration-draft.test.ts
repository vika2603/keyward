import { beforeEach, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  defaultGeneratorChoices,
  defaultUsernameOptions,
  generateUsername,
  generatorChoicesItem,
} from "@/lib/generator"
import { getSettings } from "@/lib/settings"
import {
  activeChange,
  beginChange,
  changeFirst,
  endChange,
} from "./password-change"
import {
  expireRegistration,
  forgetRegistration,
  registrationDraft,
  rememberRegistration,
} from "./registration-draft"
import { evaluateReadySubmission } from "./save-decision"
import { registrationPreview, rememberAlias } from "./signup"
import { accountVault, appleVault, fakeProviders } from "./test-support"

const page = new URL("https://example.test/join")
beforeEach(() => {
  fakeBrowser.reset()
  vi.restoreAllMocks()
})
it("keeps concurrent fills within a tab and page, with an absolute ten-minute limit", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1000)
  try {
    await Promise.all([
      rememberRegistration(1, page, "email", "hello@example.test"),
      rememberRegistration(1, page, "username", "hello"),
    ])
    expect((await registrationDraft(1, page))?.values).toEqual({
      username: "hello",
      email: "hello@example.test",
    })
    expect(await registrationDraft(2, page)).toBeNull()
    expect(await registrationDraft(1, new URL("/signup", page))).toBeNull()
    expect(
      await registrationDraft(1, new URL("https://other.example.test/join")),
    ).toBeNull()
    now.mockReturnValue(599000)
    await rememberRegistration(1, page, "password", "new")
    now.mockReturnValue(601000)
    expect(await registrationDraft(1, page)).toBeNull()
    await expireRegistration("registration-expiry.1")
    expect(await fakeBrowser.storage.session.get("registration.1")).toEqual({})
    await rememberRegistration(1, page, "username", "different")
    expect((await registrationDraft(1, page))?.values).toEqual({
      username: "different",
    })
    await forgetRegistration(1)
    expect(await registrationDraft(1, page)).toBeNull()
  } finally {
    now.mockRestore()
  }
})
it("keeps the per-host choice opt-in, respects hidden methods and preserves word styles", async () => {
  const choices = {
    ...defaultGeneratorChoices,
    username: {
      ...defaultUsernameOptions,
      email: "alice@example.test",
      domain: "alias.test",
      pairWords: true,
    },
  }
  expect(generateUsername(choices.username, ["amber"])).toBe("amberAmber")
  const session = {
    token: "1",
    frameId: 0,
    tabId: 1,
    overlayFrameId: 1,
    kind: "login",
    signupField: "email",
  } as const
  await generatorChoicesItem.setValue(choices)
  await rememberAlias(page.hostname, "catchAll")
  expect((await registrationPreview(session, page)).alias).toBe("plusEmail")
  const enabled = { ...choices, rememberSiteAlias: true }
  await generatorChoicesItem.setValue(enabled)
  await rememberAlias(page.hostname, "catchAll")
  expect((await registrationPreview(session, page)).alias).toBe("catchAll")
  expect(
    (await registrationPreview(session, new URL("https://other.test"))).alias,
  ).toBe("plusEmail")
  await generatorChoicesItem.setValue({
    ...enabled,
    hiddenAliases: ["catchAll"],
  })
  expect((await registrationPreview(session, page)).alias).toBe("plusEmail")
})
it("offers a change only for an existing match, then targets the selected vault", async () => {
  const create = vi.spyOn(fakeBrowser.tabs, "create")
  const login = { id: "login", username: "alice", title: "Example" }
  const existing = { loginId: login.id, samePassword: false, editable: true }
  const { providers } = fakeProviders([
    { info: appleVault, logins: [login], existing },
    { info: accountVault, logins: [login], existing },
  ])
  await beginChange(accountVault.id, login.id, page.hostname)
  const tab = await create.mock.results[0]?.value
  const tabId = tab.id
  expect(
    await activeChange(tabId, new URL("https://different.test/")),
  ).toBeNull()
  const views = await providers.loginsForPage(page)
  const marked = await changeFirst(views, tabId, page)
  expect(
    marked.map((view) => [view.id, view.logins[0]?.changing ?? false]),
  ).toEqual([
    [appleVault.id, false],
    [accountVault.id, true],
  ])
  expect(await changeFirst(views.slice(0, 1), tabId, page)).toEqual(
    views.slice(0, 1),
  )
  const decision = await evaluateReadySubmission(
    providers,
    [appleVault, accountVault],
    await getSettings(),
    tabId,
    page,
    {
      username: "alice",
      password: "new",
      currentPassword: "old",
      isNewPassword: true,
    },
  )
  expect(decision?.updates).toEqual([
    { vaultId: accountVault.id, loginId: login.id },
  ])
  await endChange(tabId)
  expect(await activeChange(tabId, page)).toBeNull()
})
