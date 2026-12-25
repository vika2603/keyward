import { expect, it } from "vitest"
import { noteInput } from "./validation"

it("rejects unsupported sections and mismatched or invalid record fields", () => {
  const note = { name: "Test", text: "", customFields: [] }
  for (const record of [
    { kind: "login", values: {} },
    { kind: "identity", values: { privateKey: "test" } },
    { kind: "card", values: { number: 123 } },
    { kind: "sshKey", values: { privateKey: "  " } },
  ])
    expect(() => noteInput({ ...note, record })).toThrow()
})
