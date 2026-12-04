// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { Toaster } from "@/components/ui/toast"
import { updateSettings } from "@/lib/settings"
import { SitesPage } from "./sites-page"

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async () => [],
}))

function siteEntry(site: string) {
  return { site, rules: [], behavior: { autoSubmit: true } }
}

beforeEach(() => {
  fakeBrowser.reset()
  // Site icons come from the browser's favicon cache, which a test does not have.
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No favicons"))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function deleteSite(site: string) {
  const button = await screen.findByRole("button", { name: `Delete ${site}` })
  button.focus()
  fireEvent.click(button)
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: `Delete ${site}` })).toBeNull(),
  )
}

describe("Site settings", () => {
  it("moves the focus from a deleted site to the next site, else the previous one, else Add site", async () => {
    await updateSettings({
      sites: ["alpha.example", "beta.example", "gamma.example"].map(siteEntry),
    })
    render(
      <Toaster>
        <SitesPage />
      </Toaster>,
    )

    await deleteSite("alpha.example")
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Edit beta.example" }),
    )

    await deleteSite("gamma.example")
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Edit beta.example" }),
    )

    await deleteSite("beta.example")
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Add site" }),
    )
  })
})
