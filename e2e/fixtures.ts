import type { Page } from "playwright-core"
import { expect, test } from "vitest"
import { type ExtensionHarness, launchExtension } from "./harness"
import { startMockBitwarden } from "./mock-bitwarden"
import { MockPasswordsHelper, PAIRING_CODE } from "./mock-passwords-helper"
import { startTestSite } from "./test-site"

/** Start resources on demand and close them in reverse order even if later setup fails. */
function resource<T extends { close(): Promise<void> | void }>(
  start: () => Promise<T>,
) {
  return async (
    // biome-ignore lint/correctness/noEmptyPattern: Vitest parses fixture dependencies from this pattern.
    {}: object,
    { onCleanup }: { onCleanup: (close: () => void | Promise<void>) => void },
  ) => {
    const value = await start()
    onCleanup(() => value.close())
    return value
  }
}

/** Opens a test site page and waits for its network-idle shell. */
export async function openSitePage(
  extension: ExtensionHarness,
  origin: string,
  path: string,
) {
  const page = await extension.context.newPage()
  await page.goto(`${origin}/${path.replace(/^\//, "")}`, {
    waitUntil: "networkidle",
  })
  return page
}

/** Serve a test page without repeating Playwright's HTML response boilerplate. */
export function routeHtml(page: Page, url: string, body: string) {
  return page.route(url, (route) =>
    route.fulfill({ contentType: "text/html", body }),
  )
}

export const it = test
  .extend("extension", resource(launchExtension))
  .extend(
    "scrollableExtension",
    resource(() => launchExtension({ showsScrollbars: true })),
  )
  .extend("server", resource(startMockBitwarden))
  .extend("site", resource(startTestSite))
  .extend("helper", async ({ extension }, { onCleanup }) => {
    const helper = await MockPasswordsHelper.install(extension)
    onCleanup(() => helper.close())
    return helper
  })

/** Suites that reset storage between cases keep one Chrome profile and server per file. */
const perFile = { scope: "file" } as const

export const suiteTest = test
  .extend("browser", perFile, resource(launchExtension))
  .extend("server", perFile, resource(startMockBitwarden))
  .extend(
    "secondServer",
    perFile,
    resource(() =>
      startMockBitwarden({
        email: "second@keyward.test",
        userId: "user-e2e-second",
      }),
    ),
  )
  .extend("testSite", perFile, resource(startTestSite))

declare const chrome: typeof browser

/** Pairs as the popup does, without its view. */
export async function pairPasswords(
  extension: ExtensionHarness,
  restart = false,
): Promise<void> {
  const page = await extension.openExtensionPage("popup.html?window=1")
  const send = (type: string, payload: object) =>
    page.evaluate((message) => chrome.runtime.sendMessage(message), {
      keyward: 1,
      type,
      payload,
    })
  await send("apple.startPairing", { restart })
  expect(await send("apple.submitCode", { code: PAIRING_CODE })).toMatchObject({
    ok: true,
    value: { phase: "paired" },
  })
  await page.close()
}
