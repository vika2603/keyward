// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { FolderManagerDialog } from "./folder-manager-dialog"

/** What the dialog asks the background, and how it answers a new folder. */
const background = vi.hoisted(() => ({
  requests: [] as string[],
  createFolder: async (): Promise<unknown> => null,
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string) => {
    background.requests.push(type)
    return type === "popup.createFolder" ? background.createFolder() : null
  },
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
  vi.restoreAllMocks()
  background.createFolder = async () => null
  background.requests = []
})

describe("folder manager", () => {
  it("starts a subfolder at the selected path and rejects empty or duplicate segments", async () => {
    render(
      <FolderManagerDialog
        open
        onOpenChange={() => {}}
        vaultId="test"
        folders={[
          { id: "work", name: "Work" },
          { id: "lab", name: "Work/Lab" },
        ]}
        onChanged={() => {}}
      />,
    )
    const input = (await screen.findByRole("textbox")) as HTMLInputElement
    fireEvent.click(
      within(screen.getByText("Work").parentElement as HTMLElement).getByRole(
        "button",
        { name: "New subfolder" },
      ),
    )
    expect(input.value).toBe("Work/")
    expect(document.activeElement).toBe(input)
    const create = screen.getByRole("button", { name: "Create folder" })
    expect(create.hasAttribute("disabled")).toBe(true)
    fireEvent.change(input, { target: { value: "Work/ Lab " } })
    expect(create.hasAttribute("disabled")).toBe(true)
    fireEvent.change(input, { target: { value: "Work/Servers" } })
    fireEvent.click(create)
    await waitFor(() =>
      expect(background.requests).toEqual(["popup.createFolder"]),
    )
  })

  it("asks before it deletes a folder, where Escape closes only the question", async () => {
    const onChanged = vi.fn()
    const onOpenChange = vi.fn()
    render(
      <FolderManagerDialog
        open
        onOpenChange={onOpenChange}
        vaultId="bw"
        folders={[{ id: "qa", name: "Work/QA" }]}
        onChanged={onChanged}
      />,
    )
    const remove = await screen.findByRole("button", { name: "Delete folder" })

    remove.focus()
    fireEvent.click(remove, { detail: 1 })
    const question = await screen.findByRole("alertdialog", {
      name: "Delete the folder Work/QA?",
    })
    expect(
      within(question).getByText("Its items move to No folder."),
    ).toBeTruthy()
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(question).getByRole("button", { name: "Cancel" }),
      ),
    )
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    })

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(onOpenChange).not.toHaveBeenCalled()
    await waitFor(() => expect(document.activeElement).toBe(remove))
    expect(background.requests).toEqual([])

    fireEvent.click(remove, { detail: 1 })
    const again = await screen.findByRole("alertdialog")
    fireEvent.click(
      within(again).getByRole("button", { name: "Delete folder" }),
    )

    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    expect(background.requests).toEqual(["popup.deleteFolder"])
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByLabelText("Folder name (e.g. Work/Infra)"),
      ),
    )
  })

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

  it("leaves the focus alone when the dialog closed while a folder was created", async () => {
    let finishCreate = () => {}
    background.createFolder = () =>
      new Promise((resolve) => {
        finishCreate = () => resolve(null)
      })
    const outside = document.createElement("button")
    document.body.append(outside)
    const { rerender } = render(<Dialog open />)
    const name = await screen.findByLabelText("Folder name (e.g. Work/Infra)")
    fireEvent.change(name, { target: { value: "Work" } })
    fireEvent.click(screen.getByRole("button", { name: "Create folder" }))
    outside.focus()
    // A closing dialog stays on the page while it animates out, which happy-dom does not do.
    const exitAnimation = {
      finished: new Promise(() => {}),
      effect: { getTiming: () => ({ duration: 150, iterations: 1 }) },
    } as unknown as Animation
    vi.spyOn(Element.prototype, "getAnimations").mockReturnValue([
      exitAnimation,
    ])

    rerender(<Dialog open={false} />)
    await act(async () => finishCreate())

    expect(name.isConnected).toBe(true)
    expect(document.activeElement).toBe(outside)
    outside.remove()
  })
})
