import { describe, expect, it } from "vitest"
import { knownView, type View } from "./views"

describe("knownView", () => {
  it("keeps a view this popup has and falls back to the list for any other", () => {
    expect(knownView({ name: "generator" })).toEqual({ name: "generator" })
    for (const name of ["fromAnotherVersion", "toString"])
      expect(knownView({ name } as unknown as View)).toEqual({ name: "main" })
  })
})
