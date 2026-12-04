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

/** How the background answers a new folder. */
const background = vi.hoisted(() => ({
  createFolder: async (): Promise<unknown> => null,
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string) =>
    type === "popup.createFolder" ? background.createFolder() : null,
}))

/** Renders the dialog open or closed, with no folders yet. */
function Dialog({ open }: { open: boolean }) {
  return (
    <FolderManagerDialog
      open={open}
      onOpenChange={() => {}}
      vaultId="bw"
      folders={[]}
      onChanged={() => {}}
    />
  )
}

afterEach(() => {
  cleanup()
  background.createFolder = async () => null
})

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

  it("keeps the focus in the name field while a folder created with Enter is saved", async () => {
    let finishCreate = () => {}
    background.createFolder = () =>
      new Promise((resolve) => {
        finishCreate = () => resolve(null)
      })
    render(<Dialog open />)
    const name = await screen.findByLabelText("Folder name (e.g. Work/Infra)")
    fireEvent.change(name, { target: { value: "Work" } })
    name.focus()

    const form = name.closest("form")
    if (!form) throw new Error("The name field is outside the form")
    fireEvent.submit(form)

    await waitFor(() => expect(name.hasAttribute("readonly")).toBe(true))
    expect(name.matches(":disabled")).toBe(false)
    expect(document.activeElement).toBe(name)
    finishCreate()
    await waitFor(() => expect(name.hasAttribute("readonly")).toBe(false))
  })
})
