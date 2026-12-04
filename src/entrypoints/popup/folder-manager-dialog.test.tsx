// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { FolderManagerDialog } from "./folder-manager-dialog"

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async () => null,
}))

afterEach(cleanup)

describe("folder manager", () => {
  it("gives the focus back to the name field once a folder is created", async () => {
    const onChanged = vi.fn()
    render(
      <FolderManagerDialog
        open
        onOpenChange={() => {}}
        vaultId="bw"
        folders={[]}
        onChanged={onChanged}
      />,
    )
    const name = await screen.findByLabelText("Folder name (e.g. Work/Infra)")
    fireEvent.change(name, { target: { value: "Work" } })

    // A click on the button moves the focus to it, which a fired click does not.
    const create = screen.getByRole("button", { name: "Create folder" })
    create.focus()
    fireEvent.click(create)

    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    await waitFor(() => expect(document.activeElement).toBe(name))
    expect((name as HTMLInputElement).value).toBe("")
  })
})
