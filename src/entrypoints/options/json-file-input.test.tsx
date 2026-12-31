// @vitest-environment happy-dom

import { fireEvent } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { render } from "@/components/keyward/test-support"
import { JsonFileInput } from "./json-file-input"

vi.mock("@/components/keyward/notify", () => ({
  notify: vi.fn(),
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}

function file(name: string, text: ReturnType<typeof deferred<string>>) {
  return { name, text: () => text.promise } as unknown as File
}

it("keeps the newest file when an earlier read finishes later", async () => {
  const first = deferred<string>()
  const second = deferred<string>()
  const onSelect = vi.fn()
  const { container } = render(
    <JsonFileInput
      ref={null}
      parse={(data) => data as { source: string }}
      onSelect={onSelect}
    />,
  )
  const input = container.querySelector("input")
  if (!input) throw new Error("missing file input")

  fireEvent.change(input, {
    target: { files: [file("first.json", first)] },
  })
  fireEvent.change(input, {
    target: { files: [file("second.json", second)] },
  })

  second.resolve(JSON.stringify({ source: "second" }))
  await vi.waitFor(() => expect(onSelect).toHaveBeenCalledTimes(1))
  expect(onSelect).toHaveBeenCalledWith("second.json", { source: "second" })

  first.resolve(JSON.stringify({ source: "first" }))
  await Promise.resolve()
  expect(onSelect).toHaveBeenCalledTimes(1)
})
