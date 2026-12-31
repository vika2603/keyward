// @vitest-environment happy-dom

import { fireEvent, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  changeValue,
  findButton,
  findMenuItem,
  getButton,
  mockBackground,
  queryButton,
  render,
  renderWithToasts,
} from "@/components/keyward/test-support"
import { fieldRules } from "@/lib/saved-fields"
import { getSettings, settingsItem, updateSettings } from "@/lib/settings"
import { SitesPage } from "./sites-page"

mockBackground(async () => [])

function siteEntry(site: string) {
  return { site, rules: [], behavior: { autoSubmit: true } }
}

beforeEach(() => {
  fakeBrowser.reset()
  // Site icons come from the browser's favicon cache, which a test does not have.
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No favicons"))
})

async function requestDelete(site: string) {
  const button = await findButton(`Actions for ${site}`)
  button.focus()
  fireEvent.keyDown(button, { key: "ArrowDown" })
  fireEvent.click(await findMenuItem(`Delete ${site}`))
}

async function deleteSite(site: string) {
  await requestDelete(site)
  await waitFor(() => expect(queryButton(`Actions for ${site}`)).toBeNull())
}

describe("Site settings", () => {
  it.each([
    ["new.example.test", "Add site", "Add site"],
    ["listed.example.test", "Edit", "Edit site"],
  ])(
    "opens the matching editor from a lookup for %s",
    async (host, action, title) => {
      await updateSettings({ sites: [siteEntry("listed.example.test")] })
      render(<SitesPage />)
      changeValue(
        await screen.findByRole("textbox", { name: "Web address" }),
        `https://${host}/sign-in?from=sample`,
      )
      const button = await findButton(action)
      expect(button.getAttribute("aria-description")).toBe(host)
      fireEvent.click(button)
      const dialog = await screen.findByRole("dialog", { name: title })
      expect(dialog.textContent).toContain(host)
      expect(dialog.textContent).not.toContain("from=sample")
    },
  )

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
    changeValue(screen.getByRole("textbox"), "https://example.com/signin")
    expect(screen.getAllByRole("combobox")).toHaveLength(2)
    expect(screen.queryByRole("combobox", { name: /id\.example/ })).toBeNull()
    expect((await getSettings()).sites.map((item) => item.site)).toEqual([
      "example.com",
    ])
  })

  it("does not offer Undo when storage rejects a site deletion", async () => {
    await updateSettings({ sites: [siteEntry("alpha.example")] })
    renderWithToasts(<SitesPage />)
    const save = vi
      .spyOn(settingsItem, "setValue")
      .mockRejectedValueOnce(new Error("Offline"))
    await requestDelete("alpha.example")
    await waitFor(() => expect(save).toHaveBeenCalledOnce())
    await waitFor(() =>
      expect(
        document.querySelector('[data-slot="toast"][data-type="error"]'),
      ).toBeTruthy(),
    )
    expect(queryButton("Undo")).toBeNull()
    expect(getButton("Actions for alpha.example")).toBeTruthy()
  })

  it("moves the focus from a deleted site to the next site, else the previous one, else Add site", async () => {
    await updateSettings({
      sites: ["alpha.example", "beta.example", "gamma.example"].map(siteEntry),
    })
    renderWithToasts(<SitesPage />)

    await deleteSite("alpha.example")
    expect(document.activeElement).toBe(getButton("Edit beta.example"))

    await deleteSite("gamma.example")
    expect(document.activeElement).toBe(getButton("Edit beta.example"))

    await deleteSite("beta.example")
    expect(document.activeElement).toBe(getButton("Add site"))
  })

  it("deletes a group of equivalent domains with an undo, and moves the focus to the next group", async () => {
    await updateSettings({
      equivalentDomains: [
        ["alpha.example", "alpha.test"],
        ["beta.example", "beta.test"],
      ],
    })
    renderWithToasts(<SitesPage />)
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
      getButton("Edit this group of equivalent domains"),
    )
    fireEvent.click(await findButton("Undo"))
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
    renderWithToasts(<SitesPage />)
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
    renderWithToasts(<SitesPage />)
    fireEvent.click(await screen.findByRole("tab", { name: "Domain matching" }))
    const [, editBeta] = await screen.findAllByRole("button", {
      name: "Edit this group of equivalent domains",
    })
    if (!editBeta) throw new Error("No second group to edit")
    fireEvent.click(editBeta)
    await findButton("Remove beta.example")

    fireEvent.click(getButton("Delete this group of equivalent domains"))

    await waitFor(async () =>
      expect((await getSettings()).equivalentDomains).toEqual([
        ["beta.example", "beta.test"],
      ]),
    )
    expect(getButton("Remove beta.example")).toBeTruthy()
  })
})
