// @vitest-environment happy-dom

import { fireEvent, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import {
  changeValue,
  getButton,
  render,
} from "@/components/keyward/test-support"
import { t } from "@/lib/i18n"
import { EquivalentDomains } from "./equivalent-domains"

vi.mock("@/components/keyward/site-icon", () => ({ SiteIcon: () => null }))

function renderNewGroup() {
  const onChange = vi.fn()
  render(
    <EquivalentDomains
      groups={[]}
      editing={{ target: "new", chipIndex: null }}
      onStartEdit={() => {}}
      onCloseEdit={() => {}}
      onChange={onChange}
      onDelete={() => {}}
    />,
  )
  return onChange
}

function addTo(field: HTMLInputElement, text: string): void {
  changeValue(field, text)
  fireEvent.keyDown(field, { key: "Enter" })
}

/** The entries of the group's chips, as their edit buttons show them. */
function chipEntries(): string[] {
  return screen
    .queryAllByTitle(t("options.sites.domains.editChip"))
    .map((chip) => chip.textContent ?? "")
}

function shown(text: string): boolean {
  return screen.queryByText(text) !== null
}

describe("a new equivalent-domain group", () => {
  it("adds the domains typed, says which one it has already, and keeps text it cannot read", () => {
    renderNewGroup()
    const field = screen.getByPlaceholderText(
      t("options.sites.domainDialog.placeholder"),
    ) as HTMLInputElement

    addTo(field, "www.example.com example.net nope!")
    expect(chipEntries()).toEqual(["example.com", "example.net"])
    expect(shown(t("options.sites.domainDialog.invalid"))).toBe(true)
    expect(field.value).toBe("nope!")

    addTo(field, "login.example.com")
    expect(
      shown(
        t("options.sites.domainDialog.duplicate", { domain: "example.com" }),
      ),
    ).toBe(true)
    expect(field.value).toBe("")
    expect(chipEntries()).toHaveLength(2)

    addTo(field, "nope!")
    expect(shown(t("options.sites.domainDialog.invalid"))).toBe(true)
    expect(field.value).toBe("nope!")
  })

  it("adds to the draft only and refuses to save while a domain needs correction", () => {
    const save = renderNewGroup()
    const field = screen.getByPlaceholderText(
      t("options.sites.domainDialog.placeholder"),
    ) as HTMLInputElement
    const submit = getButton("Save group")
    changeValue(field, "alpha.example")
    fireEvent.click(getButton("Add to list"))
    expect(save).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(field)
    expect(submit.hasAttribute("disabled")).toBe(true)
    changeValue(field, "beta.example nope!")
    fireEvent.click(submit)
    expect(save).not.toHaveBeenCalled()
    expect(field.value).toBe("nope!")
    expect(screen.getByRole("alert")).toBeTruthy()
    changeValue(field, "gamma.example")
    fireEvent.click(submit)
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0]?.[0]([])).toEqual([
      ["alpha.example", "beta.example", "gamma.example"],
    ])
  })

  it("adds a regular expression whole, and keeps one that does not compile", () => {
    renderNewGroup()
    fireEvent.click(getButton(t("options.sites.ruleDialog.useRegex")))
    const field = screen.getByPlaceholderText(
      t("options.sites.ruleDialog.regexPlaceholder"),
    ) as HTMLInputElement

    addTo(field, "(unclosed")
    expect(shown(t("options.sites.ruleDialog.invalidRegex"))).toBe(true)
    expect(field.value).toBe("(unclosed")

    addTo(field, "^a, b$")
    expect(chipEntries()).toHaveLength(1)
    expect(field.value).toBe("")
    addTo(field, "^a, b$")
    expect(
      shown(t("options.sites.domainDialog.duplicate", { domain: "^a, b$" })),
    ).toBe(true)
    expect(chipEntries()).toHaveLength(1)
  })
})
