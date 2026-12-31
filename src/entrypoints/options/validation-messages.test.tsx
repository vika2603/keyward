// @vitest-environment happy-dom

import { fireEvent, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import {
  changeValue,
  getButton,
  render,
} from "@/components/keyward/test-support"
import { t } from "@/lib/i18n"
import { defaultSettings } from "@/lib/settings"
import { SiteLookup } from "./site-lookup"
import { SitesEditor, useSitesEditor } from "./sites-editor"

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
        settings={defaultSettings}
        vaultNames={new Map()}
        onOpenSite={() => {}}
        onOpenRule={() => {}}
        onAddSite={() => {}}
      />,
    )
    const field = screen.getByRole("textbox")

    changeValue(field, "%%%")

    expect(descriptionOf(field)).toBe(t("options.sites.lookup.invalid"))
    changeValue(field, "example.com")
    expect(field.hasAttribute("aria-describedby")).toBe(false)
  })

  it("announces the message that shows when a typed site is added", () => {
    render(<SitesField />)

    changeValue(screen.getByRole("textbox"), "%%%")
    fireEvent.click(getButton("Done"))

    expect(screen.getByRole("alert").textContent).toBe(
      t("options.sites.ruleDialog.invalidSite"),
    )
  })
})
