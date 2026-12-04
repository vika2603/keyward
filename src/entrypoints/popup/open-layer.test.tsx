// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { hasOpenPopupLayer } from "./open-layer"

function FolderSelect() {
  return (
    <Select defaultValue="none" items={[{ value: "none", label: "No folder" }]}>
      <SelectTrigger aria-label="Folder">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="none">No folder</SelectItem>
      </SelectContent>
    </Select>
  )
}

afterEach(cleanup)

describe("open popup layers", () => {
  it("ignores a select whose list stays mounted closed after its trigger had the focus", async () => {
    render(<FolderSelect />)
    act(() => screen.getByRole("combobox", { name: "Folder" }).focus())

    await waitFor(() =>
      expect(
        document.querySelector("[data-slot='select-content']"),
      ).not.toBeNull(),
    )
    expect(hasOpenPopupLayer()).toBe(false)
  })

  it("counts a select whose list is open", async () => {
    render(<FolderSelect />)
    const trigger = screen.getByRole("combobox", { name: "Folder" })
    fireEvent.click(trigger)

    await screen.findByRole("listbox")
    expect(hasOpenPopupLayer()).toBe(true)
  })
})
