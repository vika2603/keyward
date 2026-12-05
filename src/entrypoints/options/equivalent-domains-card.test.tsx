// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { t } from "@/lib/i18n"
import { EquivalentDomainsCard } from "./equivalent-domains-card"

vi.mock("@/components/keyward/site-icon", () => ({ SiteIcon: () => null }))

afterEach(cleanup)

function renderNewGroup(): void {
  render(
    <EquivalentDomainsCard
      groups={[]}
      editing={{ target: "new", chipIndex: null }}
      onStartEdit={() => {}}
      onCloseEdit={() => {}}
      onChange={() => {}}
      onDelete={() => {}}
    />,
  )
}

function addTo(field: HTMLInputElement, text: string): void {
  fireEvent.change(field, { target: { value: text } })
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
    expect(field.value).toBe("")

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

  it("adds a regular expression whole, and keeps one that does not compile", () => {
    renderNewGroup()
    fireEvent.click(
      screen.getByRole("button", {
        name: t("options.sites.ruleDialog.useRegex"),
      }),
    )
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
