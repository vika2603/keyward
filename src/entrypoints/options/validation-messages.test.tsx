// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { t } from "@/lib/i18n"
import { defaultSettings } from "@/lib/settings"
import { SiteLookup } from "./site-lookup"
import { SitesEditor, useSitesEditor } from "./sites-editor"

afterEach(cleanup)

/** The text of the elements that describe `field`, as a screen reader reads it with the field. */
function descriptionOf(field: HTMLElement): string {
  const ids = field.getAttribute("aria-describedby")?.split(" ") ?? []
  return ids
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ")
}

function SitesField() {
  const state = useSitesEditor([])
  return (
    <>
      <SitesEditor id="sites" label="Sites" state={state} />
      <button type="button" onClick={() => state.commit()}>
        Done
      </button>
    </>
  )
}

describe("settings validation messages", () => {
  it("describes a field with the message that shows while it is typed in", () => {
    render(
      <SiteLookup
        onMatching={() => {}}
        settings={defaultSettings}
        vaultNames={new Map()}
        onOpenSite={() => {}}
        onOpenRule={() => {}}
        onAddSite={() => {}}
      />,
    )
    const field = screen.getByRole("textbox")

    fireEvent.change(field, { target: { value: "%%%" } })

    expect(descriptionOf(field)).toBe(t("options.sites.lookup.invalid"))
    fireEvent.change(field, { target: { value: "example.com" } })
    expect(field.hasAttribute("aria-describedby")).toBe(false)
  })

  it("announces the message that shows when a typed site is added", () => {
    render(<SitesField />)

    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "%%%" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Done" }))

    expect(screen.getByRole("alert").textContent).toBe(
      t("options.sites.ruleDialog.invalidSite"),
    )
  })
})
