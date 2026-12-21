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
import { fieldRules } from "@/lib/saved-fields"
import { getSettings, updateSettings } from "@/lib/settings"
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
  const button = await screen.findByRole("button", {
    name: `Actions for ${site}`,
  })
  button.focus()
  fireEvent.keyDown(button, { key: "ArrowDown" })
  fireEvent.click(
    await screen.findByRole("menuitem", { name: `Delete ${site}` }),
  )
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: `Actions for ${site}` }),
    ).toBeNull(),
  )
}

describe("Site settings", () => {
  it("groups corrections by exact host, including field-only sites, without changing their origins", async () => {
    await updateSettings({ sites: [siteEntry("example.com")] })
    const key = JSON.stringify(["text", "user", "", "", ""])
    const origins = [
      "https://example.com",
      "https://example.com:8443",
      "https://id.example.com",
    ]
    await fieldRules.setValue(
      origins.map((origin) => ({ origin, key, role: "username" as const })),
    )
    render(<SitesPage />)
    await screen.findByRole("listitem", { name: "id.example.com" })
    expect(
      screen.getAllByRole("listitem", { name: "example.com" }),
    ).toHaveLength(1)
    expect(screen.getAllByRole("combobox")).toHaveLength(3)
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "https://example.com/signin" },
    })
    expect(screen.getAllByRole("combobox")).toHaveLength(2)
    expect(screen.queryByRole("combobox", { name: /id\.example/ })).toBeNull()
    expect((await getSettings()).sites.map((item) => item.site)).toEqual([
      "example.com",
    ])
  })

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

  it("deletes a group of equivalent domains with an undo, and moves the focus to the next group", async () => {
    await updateSettings({
      equivalentDomains: [
        ["alpha.example", "alpha.test"],
        ["beta.example", "beta.test"],
      ],
    })
    render(
      <Toaster>
        <SitesPage />
      </Toaster>,
    )
    fireEvent.click(await screen.findByRole("tab", { name: "Domain matching" }))
    const [deleteAlpha] = await screen.findAllByRole("button", {
      name: "Delete this group of equivalent domains",
    })
    if (!deleteAlpha) throw new Error("No group to delete")

    deleteAlpha.focus()
    fireEvent.click(deleteAlpha)

    await waitFor(async () =>
      expect((await getSettings()).equivalentDomains).toEqual([
        ["beta.example", "beta.test"],
      ]),
    )
    expect(document.activeElement).toBe(
      screen.getByRole("button", {
        name: "Edit this group of equivalent domains",
      }),
    )
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }))
    await waitFor(async () =>
      expect((await getSettings()).equivalentDomains).toEqual([
        ["alpha.example", "alpha.test"],
        ["beta.example", "beta.test"],
      ]),
    )
  })

  it("keeps both deletions when two equivalent domain groups are removed together", async () => {
    await updateSettings({
      equivalentDomains: [
        ["alpha.example", "alpha.test"],
        ["beta.example", "beta.test"],
      ],
    })
    render(
      <Toaster>
        <SitesPage />
      </Toaster>,
    )
    fireEvent.click(await screen.findByRole("tab", { name: "Domain matching" }))
    const buttons = await screen.findAllByRole("button", {
      name: "Delete this group of equivalent domains",
    })
    for (const button of buttons) fireEvent.click(button)
    await waitFor(async () =>
      expect((await getSettings()).equivalentDomains).toEqual([]),
    )
  })

  it("keeps editing a group while another group before it is deleted", async () => {
    await updateSettings({
      equivalentDomains: [
        ["alpha.example", "alpha.test"],
        ["beta.example", "beta.test"],
      ],
    })
    render(
      <Toaster>
        <SitesPage />
      </Toaster>,
    )
    fireEvent.click(await screen.findByRole("tab", { name: "Domain matching" }))
    const [, editBeta] = await screen.findAllByRole("button", {
      name: "Edit this group of equivalent domains",
    })
    if (!editBeta) throw new Error("No second group to edit")
    fireEvent.click(editBeta)
    await screen.findByRole("button", { name: "Remove beta.example" })

    fireEvent.click(
      screen.getByRole("button", {
        name: "Delete this group of equivalent domains",
      }),
    )

    await waitFor(async () =>
      expect((await getSettings()).equivalentDomains).toEqual([
        ["beta.example", "beta.test"],
      ]),
    )
    expect(
      screen.getByRole("button", { name: "Remove beta.example" }),
    ).toBeTruthy()
  })
})
